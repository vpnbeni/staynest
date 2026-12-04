import { randomUUID } from 'node:crypto'
import { and, desc, eq, gt, gte, isNull, sql } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { emailOtps, refreshTokens, users } from '../../db/schema'

export type Role = 'guest' | 'host' | 'admin'
export type OtpPurpose = 'verify_email' | 'reset_password'

export interface UserRecord {
  id: string
  email: string
  name: string
  role: Role
  passwordHash: string | null
  emailVerifiedAt: Date | null
  createdAt: Date
}

export interface OtpRecord {
  id: string
  userId: string
  purpose: OtpPurpose
  codeHash: string
  attempts: number
  expiresAt: Date
  consumedAt: Date | null
  createdAt: Date
}

export interface RefreshTokenRecord {
  id: string
  userId: string
  familyId: string
  tokenHash: string
  expiresAt: Date
  revokedAt: Date | null
  replacedById: string | null
  userAgent: string | null
  ip: string | null
  createdAt: Date
}

export type NewRefreshToken = Omit<RefreshTokenRecord, 'revokedAt' | 'replacedById'>

/** Data access for accounts, codes and sessions. AuthService depends on this, not on Postgres. */
export interface AuthRepository {
  findUserByEmail(email: string): Promise<UserRecord | undefined>
  findUserById(id: string): Promise<UserRecord | undefined>
  /** Undefined when the email is already taken (also under a race between two sign-ups). */
  createUser(user: { email: string; name: string; passwordHash: string }): Promise<UserRecord | undefined>
  /** For re-sign-up of an unverified account: the newest sign-up's name and password win. */
  updateUnverifiedUser(id: string, fields: { name: string; passwordHash: string }): Promise<void>
  markEmailVerified(id: string, at: Date): Promise<void>
  setPasswordHash(id: string, passwordHash: string): Promise<void>

  /** Stores a new code and kills any earlier open code for the same purpose, so only the latest works. */
  createOtp(otp: { userId: string; purpose: OtpPurpose; codeHash: string; expiresAt: Date; createdAt: Date }): Promise<void>
  /** The newest code that is unused and unexpired. */
  findActiveOtp(userId: string, purpose: OtpPurpose, now: Date): Promise<OtpRecord | undefined>
  /** Codes created since `since`, used or not: for send limits. Newest first. */
  recentOtps(userId: string, purpose: OtpPurpose, since: Date): Promise<{ createdAt: Date }[]>
  recordFailedOtpAttempt(otpId: string): Promise<void>
  /** Marks the code used. False if it was already used: two requests raced and only one may win. */
  consumeOtp(otpId: string, at: Date): Promise<boolean>

  insertRefreshToken(token: NewRefreshToken): Promise<void>
  findRefreshTokenByHash(tokenHash: string): Promise<RefreshTokenRecord | undefined>
  /** Revokes `oldId` and stores its replacement in one step. False if `oldId` was already revoked. */
  rotateRefreshToken(oldId: string, next: NewRefreshToken, at: Date): Promise<boolean>
  revokeRefreshToken(id: string, at: Date): Promise<void>
  revokeRefreshFamily(familyId: string, at: Date): Promise<void>
  revokeAllRefreshTokens(userId: string, at: Date): Promise<void>
}

// ── Postgres ────────────────────────────────────────────────────────────────

const userColumns = {
  id: users.id,
  email: users.email,
  name: users.name,
  role: users.role,
  passwordHash: users.passwordHash,
  emailVerifiedAt: users.emailVerifiedAt,
  createdAt: users.createdAt,
}

export class PostgresAuthRepository implements AuthRepository {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  async findUserByEmail(email: string) {
    const [row] = await this.db.select(userColumns).from(users).where(eq(users.email, email)).limit(1)
    return row
  }

  async findUserById(id: string) {
    const [row] = await this.db.select(userColumns).from(users).where(eq(users.id, id)).limit(1)
    return row
  }

  async createUser(user: { email: string; name: string; passwordHash: string }) {
    const [row] = await this.db.insert(users).values({ ...user, role: 'guest' }).onConflictDoNothing({ target: users.email }).returning(userColumns)
    return row
  }

  async updateUnverifiedUser(id: string, fields: { name: string; passwordHash: string }) {
    await this.db.update(users).set(fields).where(and(eq(users.id, id), isNull(users.emailVerifiedAt)))
  }

  async markEmailVerified(id: string, at: Date) {
    await this.db.update(users).set({ emailVerifiedAt: at }).where(and(eq(users.id, id), isNull(users.emailVerifiedAt)))
  }

  async setPasswordHash(id: string, passwordHash: string) {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, id))
  }

  async createOtp(otp: { userId: string; purpose: OtpPurpose; codeHash: string; expiresAt: Date; createdAt: Date }) {
    await this.db.transaction(async (tx) => {
      await tx
        .update(emailOtps)
        .set({ consumedAt: otp.createdAt })
        .where(and(eq(emailOtps.userId, otp.userId), eq(emailOtps.purpose, otp.purpose), isNull(emailOtps.consumedAt)))
      await tx.insert(emailOtps).values(otp)
    })
  }

  async findActiveOtp(userId: string, purpose: OtpPurpose, now: Date) {
    const [row] = await this.db
      .select()
      .from(emailOtps)
      .where(and(eq(emailOtps.userId, userId), eq(emailOtps.purpose, purpose), isNull(emailOtps.consumedAt), gt(emailOtps.expiresAt, now)))
      .orderBy(desc(emailOtps.createdAt))
      .limit(1)
    return row
  }

  async recentOtps(userId: string, purpose: OtpPurpose, since: Date) {
    return this.db
      .select({ createdAt: emailOtps.createdAt })
      .from(emailOtps)
      .where(and(eq(emailOtps.userId, userId), eq(emailOtps.purpose, purpose), gte(emailOtps.createdAt, since)))
      .orderBy(desc(emailOtps.createdAt))
  }

  async recordFailedOtpAttempt(otpId: string) {
    await this.db.update(emailOtps).set({ attempts: sql`${emailOtps.attempts} + 1` }).where(eq(emailOtps.id, otpId))
  }

  async consumeOtp(otpId: string, at: Date) {
    const rows = await this.db
      .update(emailOtps)
      .set({ consumedAt: at })
      .where(and(eq(emailOtps.id, otpId), isNull(emailOtps.consumedAt)))
      .returning({ id: emailOtps.id })
    return rows.length === 1
  }

  async insertRefreshToken(token: NewRefreshToken) {
    await this.db.insert(refreshTokens).values(token)
  }

  async findRefreshTokenByHash(tokenHash: string) {
    const [row] = await this.db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, tokenHash)).limit(1)
    return row
  }

  async rotateRefreshToken(oldId: string, next: NewRefreshToken, at: Date) {
    return this.db.transaction(async (tx) => {
      // The WHERE revoked_at IS NULL makes the check-and-revoke atomic: of two concurrent refreshes, one wins.
      const revoked = await tx
        .update(refreshTokens)
        .set({ revokedAt: at, replacedById: next.id })
        .where(and(eq(refreshTokens.id, oldId), isNull(refreshTokens.revokedAt)))
        .returning({ id: refreshTokens.id })
      if (revoked.length !== 1) return false
      await tx.insert(refreshTokens).values(next)
      return true
    })
  }

  async revokeRefreshToken(id: string, at: Date) {
    await this.db.update(refreshTokens).set({ revokedAt: at }).where(and(eq(refreshTokens.id, id), isNull(refreshTokens.revokedAt)))
  }

  async revokeRefreshFamily(familyId: string, at: Date) {
    await this.db.update(refreshTokens).set({ revokedAt: at }).where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)))
  }

  async revokeAllRefreshTokens(userId: string, at: Date) {
    await this.db.update(refreshTokens).set({ revokedAt: at }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
  }
}

// ── In memory (tests) ──────────────────────────────────────────────────────

export class MemoryAuthRepository implements AuthRepository {
  readonly users: UserRecord[] = []
  readonly otps: OtpRecord[] = []
  readonly tokens: RefreshTokenRecord[] = []

  async findUserByEmail(email: string) {
    return this.users.find((u) => u.email === email.toLowerCase())
  }

  async findUserById(id: string) {
    return this.users.find((u) => u.id === id)
  }

  async createUser(user: { email: string; name: string; passwordHash: string }) {
    if (await this.findUserByEmail(user.email)) return undefined
    const record: UserRecord = { id: randomUUID(), role: 'guest', emailVerifiedAt: null, createdAt: new Date(), ...user, email: user.email.toLowerCase() }
    this.users.push(record)
    return record
  }

  async updateUnverifiedUser(id: string, fields: { name: string; passwordHash: string }) {
    const user = await this.findUserById(id)
    if (user && !user.emailVerifiedAt) Object.assign(user, fields)
  }

  async markEmailVerified(id: string, at: Date) {
    const user = await this.findUserById(id)
    if (user && !user.emailVerifiedAt) user.emailVerifiedAt = at
  }

  async setPasswordHash(id: string, passwordHash: string) {
    const user = await this.findUserById(id)
    if (user) user.passwordHash = passwordHash
  }

  async createOtp(otp: { userId: string; purpose: OtpPurpose; codeHash: string; expiresAt: Date; createdAt: Date }) {
    for (const o of this.otps) if (o.userId === otp.userId && o.purpose === otp.purpose && !o.consumedAt) o.consumedAt = otp.createdAt
    this.otps.push({ id: randomUUID(), attempts: 0, consumedAt: null, ...otp })
  }

  async findActiveOtp(userId: string, purpose: OtpPurpose, now: Date) {
    return this.otps
      .filter((o) => o.userId === userId && o.purpose === purpose && !o.consumedAt && o.expiresAt > now)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
  }

  async recentOtps(userId: string, purpose: OtpPurpose, since: Date) {
    return this.otps
      .filter((o) => o.userId === userId && o.purpose === purpose && o.createdAt >= since)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  }

  async recordFailedOtpAttempt(otpId: string) {
    const otp = this.otps.find((o) => o.id === otpId)
    if (otp) otp.attempts++
  }

  async consumeOtp(otpId: string, at: Date) {
    const otp = this.otps.find((o) => o.id === otpId)
    if (!otp || otp.consumedAt) return false
    otp.consumedAt = at
    return true
  }

  async insertRefreshToken(token: NewRefreshToken) {
    this.tokens.push({ ...token, revokedAt: null, replacedById: null })
  }

  async findRefreshTokenByHash(tokenHash: string) {
    return this.tokens.find((t) => t.tokenHash === tokenHash)
  }

  async rotateRefreshToken(oldId: string, next: NewRefreshToken, at: Date) {
    const old = this.tokens.find((t) => t.id === oldId)
    if (!old || old.revokedAt) return false
    old.revokedAt = at
    old.replacedById = next.id
    await this.insertRefreshToken(next)
    return true
  }

  async revokeRefreshToken(id: string, at: Date) {
    for (const t of this.tokens) if (t.id === id && !t.revokedAt) t.revokedAt = at
  }

  async revokeRefreshFamily(familyId: string, at: Date) {
    for (const t of this.tokens) if (t.familyId === familyId && !t.revokedAt) t.revokedAt = at
  }

  async revokeAllRefreshTokens(userId: string, at: Date) {
    for (const t of this.tokens) if (t.userId === userId && !t.revokedAt) t.revokedAt = at
  }
}
