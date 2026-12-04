import { z } from 'zod'

/** Request and response schemas for /v1/auth and /v1/me. Shared so the sign-up form validates with the same rules. */

export const PASSWORD_MIN = 10
/** An upper bound keeps hashing cost predictable (very long inputs are a cheap DoS on argon2). */
export const PASSWORD_MAX = 128
export const OTP_LENGTH = 6

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email({ message: 'Enter a valid email address' }))

export const password = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `Use at most ${PASSWORD_MAX} characters`)

export const otpCode = z
  .string()
  .trim()
  .regex(new RegExp(`^\\d{${OTP_LENGTH}}$`), `Enter the ${OTP_LENGTH}-digit code from the email`)

export const registerBody = z
  .strictObject({
    email,
    password,
    name: z.string().trim().min(1, 'Enter your name').max(80),
  })
  .refine((b) => b.password.toLowerCase() !== b.email, { message: 'Your password cannot be your email', path: ['password'] })

/** The sign-up password is required too: it proves the person confirming is the one who signed up last. */
export const verifyEmailBody = z.strictObject({ email, code: otpCode, password: z.string().min(1).max(PASSWORD_MAX) })
export const resendCodeBody = z.strictObject({ email })
export const loginBody = z.strictObject({ email, password: z.string().min(1).max(PASSWORD_MAX) })
export const forgotPasswordBody = z.strictObject({ email })
export const resetPasswordBody = z.strictObject({ email, code: otpCode, newPassword: password })

export const userDto = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: z.enum(['guest', 'host', 'admin']),
  emailVerified: z.boolean(),
  createdAt: z.string(),
})
export type UserDto = z.infer<typeof userDto>

/** The refresh token travels only in an httpOnly cookie, never in this body. */
export const sessionDto = z.object({
  accessToken: z.string(),
  /** Seconds until accessToken expires; refresh a little before. */
  expiresIn: z.number().int(),
  user: userDto,
})
export type SessionDto = z.infer<typeof sessionDto>

/** For endpoints that must not reveal whether an account exists. */
export const acceptedDto = z.object({ message: z.string() })
