import { hash, verify } from '@node-rs/argon2'

/**
 * argon2id with the library defaults (19 MiB memory, 2 passes, 1 lane), which match OWASP's minimum recommendation.
 * Raise memoryCost once you have measured login latency on production hardware.
 */
export const hashPassword = (password: string): Promise<string> => hash(password)

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password)
  } catch {
    return false // malformed hash: treat as a wrong password, never as a crash
  }
}

let dummyHash: Promise<string> | undefined

/**
 * Burns the same time as a real check when the account doesn't exist, so response time doesn't reveal which
 * emails are registered.
 */
export async function verifyAgainstDummy(password: string): Promise<false> {
  dummyHash ??= hash('dummy-password-for-timing-only')
  await verifyPassword(await dummyHash, password)
  return false
}
