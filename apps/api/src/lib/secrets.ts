import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { OTP_LENGTH } from '@staynest/shared'

/** A 6-digit code from a cryptographic RNG (leading zeros kept). */
export const generateOtp = (): string => String(randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, '0')

/** OTPs are stored as an HMAC bound to the user and purpose, so a leaked row can't be replayed elsewhere. */
export const hashOtp = (secret: string, userId: string, purpose: string, code: string): string =>
  createHmac('sha256', secret).update(`${userId}:${purpose}:${code}`).digest('hex')

/** Refresh tokens are 256 random bits; the database keeps only their SHA-256. */
export const generateRefreshToken = (): string => randomBytes(32).toString('base64url')
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex')
  const right = Buffer.from(b, 'hex')
  return left.length === right.length && timingSafeEqual(left, right)
}
