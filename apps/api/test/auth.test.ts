import { afterEach, describe, expect, it } from 'vitest'
import type { SessionDto } from '@staynest/shared'
import { REFRESH_COOKIE } from '../src/modules/auth/routes'
import { AUTH_RULES, GENERIC_CODE_SENT } from '../src/modules/auth/service'
import { NOW, testApp } from './helpers'

type Built = Awaited<ReturnType<typeof testApp>>
let built: Built | undefined
let clock = NOW

async function setup(env: Parameters<typeof testApp>[1] = {}) {
  clock = NOW
  built = await testApp({ now: () => clock }, env)
  return built
}
const advance = (seconds: number) => (clock = new Date(clock.getTime() + seconds * 1000))

afterEach(async () => {
  await built?.app.close()
  built = undefined
})

const EMAIL = 'asha@example.com'
const PASSWORD = 'correct horse battery'

const post = (app: Built['app'], url: string, payload: object, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: `/v1/auth/${url}`, payload, headers })

/** The 6-digit code from the newest email to `to`. */
function codeFrom(b: Built, to = EMAIL): string {
  const subject = b.jobs.lastTo(to)?.subject ?? ''
  const match = /\b(\d{6})\b/.exec(subject)
  if (!match) throw new Error(`no code email to ${to}; last subject: "${subject}"`)
  return match[1]
}

function refreshCookie(res: { cookies: { name: string; value: string }[] }): string {
  const cookie = res.cookies.find((c) => c.name === REFRESH_COOKIE)
  if (!cookie) throw new Error('no refresh cookie set')
  return cookie.value
}

const withCookie = (value: string) => ({ cookie: `${REFRESH_COOKIE}=${value}` })

/** Registers and verifies an account; returns the session and its refresh cookie. */
async function signUp(b: Built, email = EMAIL, password = PASSWORD) {
  expect((await post(b.app, 'register', { email, password, name: 'Asha' })).statusCode).toBe(202)
  const res = await post(b.app, 'verify-email', { email, code: codeFrom(b, email), password })
  expect(res.statusCode, res.body).toBe(200)
  return { session: res.json<SessionDto>(), cookie: refreshCookie(res) }
}

describe('sign-up and email verification', () => {
  it('creates an unverified account, emails a code, and signs in once the email is confirmed', async () => {
    const b = await setup()
    const res = await post(b.app, 'register', { email: ' Asha@Example.com ', password: PASSWORD, name: 'Asha' })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({ message: GENERIC_CODE_SENT })
    expect(b.authRepo.users[0]).toMatchObject({ email: EMAIL, emailVerifiedAt: null })
    expect(b.authRepo.users[0].passwordHash).toMatch(/^\$argon2id\$/)

    // The password is right, but the email is not confirmed yet.
    expect((await post(b.app, 'login', { email: EMAIL, password: PASSWORD })).json().error.code).toBe('EMAIL_NOT_VERIFIED')

    const verified = await post(b.app, 'verify-email', { email: EMAIL, code: codeFrom(b), password: PASSWORD })
    expect(verified.statusCode).toBe(200)
    const session = verified.json<SessionDto>()
    expect(session).toMatchObject({ expiresIn: 900, user: { email: EMAIL, name: 'Asha', role: 'guest', emailVerified: true } })

    const cookie = verified.cookies.find((c) => c.name === REFRESH_COOKIE)!
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Strict', path: '/v1/auth' })
    expect(verified.body).not.toContain(cookie.value) // the refresh token never appears in the body

    const me = await b.app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${session.accessToken}` } })
    expect(me.json()).toMatchObject({ email: EMAIL, emailVerified: true })
  })

  it('stores only a hash of the code, and rejects a wrong one', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const code = codeFrom(b)
    expect(b.authRepo.otps[0].codeHash).not.toContain(code)
    const wrong = code === '000000' ? '111111' : '000000'
    const res = await post(b.app, 'verify-email', { email: EMAIL, code: wrong, password: PASSWORD })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_CODE')
  })

  it('locks a code after too many wrong guesses, even if the right one comes next', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const code = codeFrom(b)
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < AUTH_RULES.otpMaxAttempts; i++) await post(b.app, 'verify-email', { email: EMAIL, code: wrong, password: PASSWORD })
    const res = await post(b.app, 'verify-email', { email: EMAIL, code, password: PASSWORD })
    expect(res.json().error.code).toBe('CODE_LOCKED')
  })

  it('expires codes after 10 minutes', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const code = codeFrom(b)
    advance(AUTH_RULES.otpTtlMinutes * 60 + 1)
    expect((await post(b.app, 'verify-email', { email: EMAIL, code, password: PASSWORD })).json().error.code).toBe('INVALID_CODE')
  })

  it('waits a minute between codes, and only the newest code works', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const first = codeFrom(b)
    await post(b.app, 'resend-code', { email: EMAIL })
    expect(b.jobs.sent).toHaveLength(1) // too soon: nothing sent, same generic answer

    advance(AUTH_RULES.otpResendCooldownSeconds + 1)
    expect((await post(b.app, 'resend-code', { email: EMAIL })).statusCode).toBe(202)
    expect(b.jobs.sent).toHaveLength(2)
    const second = codeFrom(b)

    if (first !== second) {
      expect((await post(b.app, 'verify-email', { email: EMAIL, code: first, password: PASSWORD })).json().error.code).toBe('INVALID_CODE')
    }
    expect((await post(b.app, 'verify-email', { email: EMAIL, code: second, password: PASSWORD })).statusCode).toBe(200)
  })

  it('caps codes at 5 per hour per account', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    for (let i = 0; i < 10; i++) {
      advance(AUTH_RULES.otpResendCooldownSeconds + 1)
      await post(b.app, 'resend-code', { email: EMAIL })
    }
    expect(b.jobs.sent).toHaveLength(AUTH_RULES.otpMaxPerHour)
  })

  it('does not reveal whether an email is registered, and tells the real owner instead', async () => {
    const b = await setup()
    await signUp(b)
    const res = await post(b.app, 'register', { email: EMAIL, password: 'a different password', name: 'Mallory' })
    expect(res.statusCode).toBe(202)
    expect(res.json()).toEqual({ message: GENERIC_CODE_SENT })
    expect(b.jobs.lastTo(EMAIL)?.subject).toBe('You already have a StayNest account')
    // The existing password still works; the attempt changed nothing.
    expect((await post(b.app, 'login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(200)
    expect((await post(b.app, 'resend-code', { email: 'nobody@example.com' })).json()).toEqual({ message: GENERIC_CODE_SENT })
  })

  it('stops someone without the inbox from claiming an email they signed up first', async () => {
    const b = await setup()
    // An attacker signs up with the victim's address. They never see the code, which goes to the victim's inbox.
    await post(b.app, 'register', { email: EMAIL, password: 'attacker password!', name: 'Mallory' })
    advance(AUTH_RULES.otpResendCooldownSeconds + 1)
    // The victim signs up later; their password and name replace the attacker's.
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const code = codeFrom(b)

    const withAttackerPassword = await post(b.app, 'verify-email', { email: EMAIL, code, password: 'attacker password!' })
    expect(withAttackerPassword.json().error.code).toBe('PASSWORD_MISMATCH')
    const res = await post(b.app, 'verify-email', { email: EMAIL, code, password: PASSWORD })
    expect(res.json<SessionDto>().user.name).toBe('Asha')
    expect((await post(b.app, 'login', { email: EMAIL, password: 'attacker password!' })).statusCode).toBe(401)
  })

  it.each([
    [{ email: 'not-an-email', password: PASSWORD, name: 'A' }, 'email'],
    [{ email: EMAIL, password: 'short', name: 'A' }, 'password'],
    [{ email: EMAIL, password: 'x'.repeat(129), name: 'A' }, 'password'],
    [{ email: 'longpassword@example.com', password: 'LongPassword@example.com', name: 'A' }, 'password'],
    [{ email: EMAIL, password: PASSWORD, name: '' }, 'name'],
    [{ email: EMAIL, password: PASSWORD, name: 'A', role: 'admin' }, ''],
  ])('rejects an invalid sign-up %#', async (payload, field) => {
    const b = await setup()
    const res = await post(b.app, 'register', payload)
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('VALIDATION_ERROR')
    if (field) expect(res.json().error.details.map((d: { field: string }) => d.field)).toContain(field)
    expect(b.authRepo.users).toHaveLength(0)
  })
})

describe('sign-in', () => {
  it('gives the same answer for an unknown email and a wrong password', async () => {
    const b = await setup()
    await signUp(b)
    const unknown = await post(b.app, 'login', { email: 'nobody@example.com', password: PASSWORD })
    const wrong = await post(b.app, 'login', { email: EMAIL, password: 'wrong password!!' })
    expect(unknown.statusCode).toBe(401)
    expect(unknown.json()).toEqual(wrong.json())
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS')
  })

  it('locks an account for 15 minutes after 5 wrong passwords, from any IP', async () => {
    const b = await setup()
    await signUp(b)
    for (let i = 0; i < AUTH_RULES.loginMaxFailures; i++) {
      await b.app.inject({ method: 'POST', url: '/v1/auth/login', payload: { email: EMAIL, password: 'nope nope nope' }, remoteAddress: `10.0.0.${i}` })
    }
    const res = await post(b.app, 'login', { email: EMAIL, password: PASSWORD })
    expect(res.statusCode).toBe(429)
    expect(res.json().error.code).toBe('TOO_MANY_ATTEMPTS')
  })

  it('limits sign-up attempts per IP', async () => {
    const b = await setup()
    const codes = []
    for (let i = 0; i < 6; i++) codes.push((await post(b.app, 'register', { email: `u${i}@example.com`, password: PASSWORD, name: 'U' })).statusCode)
    expect(codes).toEqual([202, 202, 202, 202, 202, 429])
  })
})

describe('sessions', () => {
  it('rotates the refresh cookie on every refresh', async () => {
    const b = await setup()
    const { cookie } = await signUp(b)
    const res = await post(b.app, 'refresh', {}, withCookie(cookie))
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json<SessionDto>().user.email).toBe(EMAIL)
    const next = refreshCookie(res)
    expect(next).not.toBe(cookie)
    expect((await post(b.app, 'refresh', {}, withCookie(next))).statusCode).toBe(200)
  })

  it('treats a replaced cookie used again within seconds as a race between tabs, not theft', async () => {
    const b = await setup()
    const { cookie } = await signUp(b)
    const next = refreshCookie(await post(b.app, 'refresh', {}, withCookie(cookie)))
    advance(2)
    expect((await post(b.app, 'refresh', {}, withCookie(cookie))).statusCode).toBe(401)
    expect((await post(b.app, 'refresh', {}, withCookie(next))).statusCode).toBe(200) // the session survives
  })

  it('revokes the whole session when a replaced cookie shows up later (stolen token)', async () => {
    const b = await setup()
    const { cookie } = await signUp(b)
    const next = refreshCookie(await post(b.app, 'refresh', {}, withCookie(cookie)))
    advance(AUTH_RULES.refreshReuseGraceSeconds + 1)
    const replay = await post(b.app, 'refresh', {}, withCookie(cookie))
    expect(replay.json().error.code).toBe('INVALID_REFRESH_TOKEN')
    expect((await post(b.app, 'refresh', {}, withCookie(next))).statusCode).toBe(401) // the thief's copy is dead too
  })

  it('refuses a missing, unknown or expired refresh cookie and clears it', async () => {
    const b = await setup()
    expect((await post(b.app, 'refresh', {})).statusCode).toBe(401)
    const unknown = await post(b.app, 'refresh', {}, withCookie('made-up'))
    expect(unknown.statusCode).toBe(401)
    expect(unknown.cookies.find((c) => c.name === REFRESH_COOKIE)?.value).toBe('')

    const { cookie } = await signUp(b)
    advance(31 * 86_400)
    expect((await post(b.app, 'refresh', {}, withCookie(cookie))).statusCode).toBe(401)
  })

  it('refuses the cookie routes from a foreign origin', async () => {
    const b = await setup()
    const { cookie } = await signUp(b)
    const res = await post(b.app, 'refresh', {}, { ...withCookie(cookie), origin: 'https://evil.example' })
    expect(res.statusCode).toBe(403)
    expect(res.json().error.code).toBe('FORBIDDEN_ORIGIN')
    expect((await post(b.app, 'refresh', {}, { ...withCookie(cookie), origin: 'http://localhost:5173' })).statusCode).toBe(200)
  })

  it('signs out this browser, or every device', async () => {
    const b = await setup()
    const laptop = await signUp(b)
    const phone = await post(b.app, 'login', { email: EMAIL, password: PASSWORD })

    const out = await post(b.app, 'logout', {}, withCookie(laptop.cookie))
    expect(out.statusCode).toBe(204)
    expect((await post(b.app, 'refresh', {}, withCookie(laptop.cookie))).statusCode).toBe(401)
    expect((await post(b.app, 'refresh', {}, withCookie(refreshCookie(phone)))).statusCode).toBe(200)

    const again = await post(b.app, 'login', { email: EMAIL, password: PASSWORD })
    const all = await post(b.app, 'logout-all', {}, { authorization: `Bearer ${again.json<SessionDto>().accessToken}` })
    expect(all.statusCode).toBe(204)
    expect((await post(b.app, 'refresh', {}, withCookie(refreshCookie(again)))).statusCode).toBe(401)
  })
})

describe('access tokens', () => {
  it('requires a valid bearer token', async () => {
    const b = await setup()
    const { session } = await signUp(b)
    const me = (authorization?: string) => b.app.inject({ url: '/v1/me', headers: authorization ? { authorization } : {} })
    expect((await me()).json().error.code).toBe('UNAUTHORIZED')
    expect((await me(`Bearer ${session.accessToken}x`)).json().error.code).toBe('UNAUTHORIZED')
    const forged = b.app.jwt.sign({ sub: session.user.id, role: 'admin' }, { key: 'another-secret-another-secret-another' })
    expect((await me(`Bearer ${forged}`)).statusCode).toBe(401)
    expect((await me(`Bearer ${session.accessToken}`)).statusCode).toBe(200)
  })

  it('says when a token has expired, so the client knows to refresh', async () => {
    const b = await setup()
    const { session } = await signUp(b)
    const shortLived = b.app.jwt.sign({ sub: session.user.id, role: 'guest' }, { expiresIn: '1ms' })
    await new Promise((resolve) => setTimeout(resolve, 20))
    const res = await b.app.inject({ url: '/v1/me', headers: { authorization: `Bearer ${shortLived}` } })
    expect(res.json().error.code).toBe('TOKEN_EXPIRED')
  })
})

describe('password reset', () => {
  it('resets with an emailed code, signs out everywhere, and keeps quiet about unknown emails', async () => {
    const b = await setup()
    const { cookie } = await signUp(b)
    expect((await post(b.app, 'forgot-password', { email: 'nobody@example.com' })).json()).toEqual({ message: GENERIC_CODE_SENT })

    advance(AUTH_RULES.otpResendCooldownSeconds + 1)
    expect((await post(b.app, 'forgot-password', { email: EMAIL })).statusCode).toBe(202)
    const code = codeFrom(b)
    expect(b.jobs.lastTo(EMAIL)?.subject).toContain('password reset')

    const res = await post(b.app, 'reset-password', { email: EMAIL, code, newPassword: 'a brand new password' })
    expect(res.statusCode, res.body).toBe(200)
    expect(b.jobs.lastTo(EMAIL)?.subject).toBe('Your StayNest password was changed')
    expect((await post(b.app, 'refresh', {}, withCookie(cookie))).statusCode).toBe(401)
    expect((await post(b.app, 'login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(401)
    expect((await post(b.app, 'login', { email: EMAIL, password: 'a brand new password' })).statusCode).toBe(200)
    // The code is single-use.
    expect((await post(b.app, 'reset-password', { email: EMAIL, code, newPassword: 'yet another password' })).statusCode).toBe(400)
  })

  it('does not accept a sign-up code as a reset code', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    const signUpCode = codeFrom(b)
    await post(b.app, 'verify-email', { email: EMAIL, code: signUpCode, password: PASSWORD })
    const res = await post(b.app, 'reset-password', { email: EMAIL, code: signUpCode, newPassword: 'a brand new password' })
    expect(res.json().error.code).toBe('INVALID_CODE')
  })
})

describe('AUTH_SKIP_EMAIL_VERIFICATION', () => {
  it('confirms the account at sign-up, emails no code, and lets the user sign in at once', async () => {
    const b = await setup({ AUTH_SKIP_EMAIL_VERIFICATION: true })
    expect((await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })).statusCode).toBe(202)
    expect(b.jobs.lastTo(EMAIL)).toBeUndefined()
    const res = await post(b.app, 'login', { email: EMAIL, password: PASSWORD })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json<SessionDto>().user.emailVerified).toBe(true)
  })

  it('does not let a second sign-up change a confirmed account', async () => {
    const b = await setup({ AUTH_SKIP_EMAIL_VERIFICATION: true })
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    await post(b.app, 'register', { email: EMAIL, password: 'attacker password!', name: 'Mallory' })
    expect((await post(b.app, 'login', { email: EMAIL, password: 'attacker password!' })).statusCode).toBe(401)
    expect((await post(b.app, 'login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(200)
  })

  it('lets accounts left unconfirmed from before sign in', async () => {
    const b = await setup()
    await post(b.app, 'register', { email: EMAIL, password: PASSWORD, name: 'Asha' })
    await b.app.close()
    const skip = await testApp({ auth: b.authRepo, now: () => clock }, { AUTH_SKIP_EMAIL_VERIFICATION: true })
    built = skip
    expect((await post(skip.app, 'login', { email: EMAIL, password: PASSWORD })).statusCode).toBe(200)
  })
})
