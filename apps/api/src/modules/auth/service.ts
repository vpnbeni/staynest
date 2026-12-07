import { randomUUID } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import type { SessionDto, UserDto } from '@staynest/shared'
import type { AttemptCounter } from '../../lib/attempts'
import * as emails from '../../lib/emails'
import { AppError } from '../../lib/errors'
import type { Email } from '../../lib/mailer'
import type { Jobs } from '../../jobs/producer'
import { hashPassword, verifyAgainstDummy, verifyPassword } from '../../lib/password'
import { generateOtp, generateRefreshToken, hashOtp, hashToken, safeEqualHex } from '../../lib/secrets'
import type { AuthRepository, OtpPurpose, RefreshTokenRecord, Role, UserRecord } from './repository'

/** Tunables, kept together so the rules are visible in one place. */
export const AUTH_RULES = {
  otpTtlMinutes: 10,
  otpMaxAttempts: 5,
  /** Minimum gap between two codes for the same account. */
  otpResendCooldownSeconds: 60,
  otpMaxPerHour: 5,
  loginMaxFailures: 5,
  loginFailureWindowSeconds: 15 * 60,
  /** A refresh token used again within this many seconds of being replaced is treated as a race (two tabs), not theft. */
  refreshReuseGraceSeconds: 10,
} as const

/** Same text whether or not the account exists, so these endpoints can't be used to discover who has an account. */
export const GENERIC_CODE_SENT = 'If this email can be used, we have sent a 6-digit code to it.'

export interface AccessTokenSigner {
  sign(claims: { sub: string; role: Role }): string
}

export interface RequestMeta {
  ip: string
  userAgent?: string
}

export interface IssuedSession {
  session: SessionDto
  refreshToken: string
  refreshExpiresAt: Date
}

export interface AuthServiceOptions {
  otpSecret: string
  accessTokenTtlSeconds: number
  refreshTokenTtlDays: number
  /** AUTH_SKIP_EMAIL_VERIFICATION: accounts are confirmed at sign-up and no code is emailed. */
  skipEmailVerification?: boolean
  now?: () => Date
}

const invalidCredentials = () => new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is wrong.')
const invalidCode = () => new AppError(400, 'INVALID_CODE', 'That code is wrong or has expired. Request a new one.')
const invalidRefresh = () => new AppError(401, 'INVALID_REFRESH_TOKEN', 'Your session has ended. Sign in again.')

export class AuthService {
  private readonly repo: AuthRepository
  private readonly jobs: Jobs
  private readonly attempts: AttemptCounter
  private readonly signer: AccessTokenSigner
  private readonly log: FastifyBaseLogger
  private readonly opts: AuthServiceOptions
  private readonly now: () => Date

  constructor(deps: { repo: AuthRepository; jobs: Jobs; attempts: AttemptCounter; signer: AccessTokenSigner; log: FastifyBaseLogger }, opts: AuthServiceOptions) {
    this.repo = deps.repo
    this.jobs = deps.jobs
    this.attempts = deps.attempts
    this.signer = deps.signer
    this.log = deps.log
    this.opts = opts
    this.now = opts.now ?? (() => new Date())
    if (opts.skipEmailVerification) this.log.warn('AUTH_SKIP_EMAIL_VERIFICATION is on: sign-ups are not email-verified')
  }

  // ── Sign-up and email verification ──────────────────────────────────────

  /**
   * Always answers the same way. New email: create the account and send a code. Unverified account: the newest
   * sign-up's name and password replace the old ones, and a fresh code is sent (verification requires that password,
   * so whoever registered first without owning the inbox can never take the account). Verified account: tell the owner.
   */
  async register(input: { email: string; password: string; name: string }): Promise<void> {
    const passwordHash = await hashPassword(input.password)
    const created = await this.repo.createUser({ email: input.email, name: input.name, passwordHash })
    if (this.opts.skipEmailVerification) {
      // No code is sent. A new or still-unconfirmed account is confirmed now; a confirmed one is left untouched.
      const user = created ?? (await this.repo.findUserByEmail(input.email))
      if (!user || user.emailVerifiedAt) return
      if (!created) await this.repo.updateUnverifiedUser(user.id, { name: input.name, passwordHash })
      await this.repo.markEmailVerified(user.id, this.now())
      return
    }
    if (created) {
      await this.sendCode(created, 'verify_email')
      return
    }
    const existing = await this.repo.findUserByEmail(input.email)
    if (!existing) return
    if (existing.emailVerifiedAt) {
      this.deliver(emails.accountAlreadyExists(existing.email, existing.name))
      return
    }
    await this.repo.updateUnverifiedUser(existing.id, { name: input.name, passwordHash })
    await this.sendCode({ ...existing, name: input.name }, 'verify_email')
  }

  async resendVerification(email: string): Promise<void> {
    const user = await this.repo.findUserByEmail(email)
    if (user && !user.emailVerifiedAt) await this.sendCode(user, 'verify_email')
  }

  /** Confirms the email with the code and the sign-up password, then signs the user in. */
  async verifyEmail(input: { email: string; code: string; password: string }, meta: RequestMeta): Promise<IssuedSession> {
    const user = await this.repo.findUserByEmail(input.email)
    if (!user || user.emailVerifiedAt || !user.passwordHash) throw invalidCode()
    const otp = await this.checkCode(user, 'verify_email', input.code)
    if (!(await verifyPassword(user.passwordHash, input.password))) {
      await this.repo.recordFailedOtpAttempt(otp.id)
      throw new AppError(
        401,
        'PASSWORD_MISMATCH',
        'That password does not match the latest sign-up for this email. Use the password you signed up with, or sign up again.',
      )
    }
    if (!(await this.repo.consumeOtp(otp.id, this.now()))) throw invalidCode()
    const verifiedAt = this.now()
    await this.repo.markEmailVerified(user.id, verifiedAt)
    return this.issueSession({ ...user, emailVerifiedAt: verifiedAt }, meta, randomUUID())
  }

  // ── Sign-in and sessions ────────────────────────────────────────────────

  async login(input: { email: string; password: string }, meta: RequestMeta): Promise<IssuedSession> {
    const failuresKey = `login-fail:${input.email}`
    if ((await this.attempts.count(failuresKey)) >= AUTH_RULES.loginMaxFailures) {
      throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong passwords for this account. Wait 15 minutes or reset your password.')
    }

    const user = await this.repo.findUserByEmail(input.email)
    const ok = user?.passwordHash ? await verifyPassword(user.passwordHash, input.password) : await verifyAgainstDummy(input.password)
    if (!user || !ok) {
      await this.attempts.add(failuresKey, AUTH_RULES.loginFailureWindowSeconds)
      throw invalidCredentials()
    }
    // Only reachable with the right password, so this does not reveal anything to a stranger.
    if (!user.emailVerifiedAt && this.opts.skipEmailVerification) {
      // Accounts created before the switch was turned on.
      user.emailVerifiedAt = this.now()
      await this.repo.markEmailVerified(user.id, user.emailVerifiedAt)
    }
    if (!user.emailVerifiedAt) {
      throw new AppError(403, 'EMAIL_NOT_VERIFIED', 'Confirm your email first. We can send you a new code.')
    }
    await this.attempts.reset(failuresKey)
    return this.issueSession(user, meta, randomUUID())
  }

  /**
   * Swaps a refresh token for a new one (rotation). If a token that was already swapped shows up again after the
   * grace period, someone copied it: every session descended from the same sign-in is revoked.
   */
  async refresh(refreshToken: string | undefined, meta: RequestMeta): Promise<IssuedSession> {
    if (!refreshToken) throw invalidRefresh()
    const now = this.now()
    const current = await this.repo.findRefreshTokenByHash(hashToken(refreshToken))
    if (!current) throw invalidRefresh()

    if (current.revokedAt) {
      const withinGrace = current.replacedById && now.getTime() - current.revokedAt.getTime() < AUTH_RULES.refreshReuseGraceSeconds * 1000
      if (!withinGrace) {
        await this.repo.revokeRefreshFamily(current.familyId, now)
        this.log.warn({ userId: current.userId, familyId: current.familyId, ip: meta.ip }, 'refresh token reuse detected; family revoked')
      }
      throw invalidRefresh()
    }
    if (current.expiresAt <= now) throw invalidRefresh()

    const user = await this.repo.findUserById(current.userId)
    if (!user) throw invalidRefresh()

    const next = this.newRefreshToken(user.id, current.familyId, meta)
    if (!(await this.repo.rotateRefreshToken(current.id, next.record, now))) throw invalidRefresh()
    return { session: this.sessionFor(user), refreshToken: next.token, refreshExpiresAt: next.record.expiresAt }
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken) return
    const current = await this.repo.findRefreshTokenByHash(hashToken(refreshToken))
    if (current) await this.repo.revokeRefreshToken(current.id, this.now())
  }

  async logoutEverywhere(userId: string): Promise<void> {
    await this.repo.revokeAllRefreshTokens(userId, this.now())
  }

  async me(userId: string): Promise<UserDto> {
    const user = await this.repo.findUserById(userId)
    if (!user) throw new AppError(401, 'UNAUTHORIZED', 'Sign in again.')
    return toUserDto(user)
  }

  // ── Password reset ──────────────────────────────────────────────────────

  async forgotPassword(email: string): Promise<void> {
    const user = await this.repo.findUserByEmail(email)
    if (user?.emailVerifiedAt) await this.sendCode(user, 'reset_password')
  }

  /** Sets the new password and signs the account out everywhere. The user then signs in with it. */
  async resetPassword(input: { email: string; code: string; newPassword: string }): Promise<void> {
    const user = await this.repo.findUserByEmail(input.email)
    if (!user?.emailVerifiedAt) throw invalidCode()
    const otp = await this.checkCode(user, 'reset_password', input.code)
    if (!(await this.repo.consumeOtp(otp.id, this.now()))) throw invalidCode()
    await this.repo.setPasswordHash(user.id, await hashPassword(input.newPassword))
    await this.repo.revokeAllRefreshTokens(user.id, this.now())
    await this.attempts.reset(`login-fail:${user.email}`)
    this.deliver(emails.passwordChanged(user.email, user.name))
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  /** Sends a code unless this account got one too recently. Silent either way (the caller answers generically). */
  private async sendCode(user: UserRecord, purpose: OtpPurpose): Promise<void> {
    const now = this.now()
    const lastHour = await this.repo.recentOtps(user.id, purpose, new Date(now.getTime() - 3_600_000))
    const newest = lastHour[0]
    if (newest && now.getTime() - newest.createdAt.getTime() < AUTH_RULES.otpResendCooldownSeconds * 1000) return
    if (lastHour.length >= AUTH_RULES.otpMaxPerHour) {
      this.log.warn({ userId: user.id, purpose }, 'code send limit reached')
      return
    }

    const code = generateOtp()
    await this.repo.createOtp({
      userId: user.id,
      purpose,
      codeHash: hashOtp(this.opts.otpSecret, user.id, purpose, code),
      expiresAt: new Date(now.getTime() + AUTH_RULES.otpTtlMinutes * 60_000),
      createdAt: now,
    })
    const email =
      purpose === 'verify_email'
        ? emails.verifyEmailCode(user.email, user.name, code, AUTH_RULES.otpTtlMinutes)
        : emails.resetPasswordCode(user.email, user.name, code, AUTH_RULES.otpTtlMinutes)
    this.deliver(email)
  }

  /** Checks a code without using it up. Wrong guesses count; after the limit the code is dead. */
  private async checkCode(user: UserRecord, purpose: OtpPurpose, code: string) {
    const otp = await this.repo.findActiveOtp(user.id, purpose, this.now())
    if (!otp) throw invalidCode()
    if (otp.attempts >= AUTH_RULES.otpMaxAttempts) {
      throw new AppError(400, 'CODE_LOCKED', 'Too many wrong codes. Request a new one.')
    }
    if (!safeEqualHex(otp.codeHash, hashOtp(this.opts.otpSecret, user.id, purpose, code))) {
      await this.repo.recordFailedOtpAttempt(otp.id)
      throw invalidCode()
    }
    return otp
  }

  /**
   * Queues the email for the worker, which retries if the mail server is down. Not awaited: response time must not
   * reveal whether an email was sent. If even queueing fails (Redis down), it is logged.
   */
  private deliver(email: Email) {
    this.jobs.sendEmail(email).catch((error: unknown) => this.log.error({ err: error, subject: email.subject }, 'email could not be queued'))
  }

  private newRefreshToken(userId: string, familyId: string, meta: RequestMeta) {
    const token = generateRefreshToken()
    const now = this.now()
    const record: Omit<RefreshTokenRecord, 'revokedAt' | 'replacedById'> = {
      id: randomUUID(),
      userId,
      familyId,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + this.opts.refreshTokenTtlDays * 86_400_000),
      userAgent: meta.userAgent?.slice(0, 300) ?? null,
      ip: meta.ip,
      createdAt: now,
    }
    return { token, record }
  }

  private async issueSession(user: UserRecord, meta: RequestMeta, familyId: string): Promise<IssuedSession> {
    const next = this.newRefreshToken(user.id, familyId, meta)
    await this.repo.insertRefreshToken(next.record)
    return { session: this.sessionFor(user), refreshToken: next.token, refreshExpiresAt: next.record.expiresAt }
  }

  private sessionFor(user: UserRecord): SessionDto {
    return {
      accessToken: this.signer.sign({ sub: user.id, role: user.role }),
      expiresIn: this.opts.accessTokenTtlSeconds,
      user: toUserDto(user),
    }
  }
}

function toUserDto(user: UserRecord): UserDto {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    emailVerified: user.emailVerifiedAt !== null,
    createdAt: user.createdAt.toISOString(),
  }
}
