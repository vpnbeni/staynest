import { z } from 'zod'

/**
 * Every setting the API reads, validated once at start-up. A missing or malformed value stops the process with a
 * clear message instead of failing later on the first request that needs it.
 */
const csv = z
  .string()
  .default('')
  .transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean))

const bool = z.enum(['true', 'false']).transform((v) => v === 'true')

/** A secret: long, and never a placeholder from .env.example once in production (checked in loadEnv). */
const secret = z.string().min(32, 'must be at least 32 characters')

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.url(),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).default(10),
  /** Cache and rate-limit counters (allkeys-lru). */
  REDIS_CACHE_URL: z.url(),
  /** BullMQ queues (noeviction). Used by the worker from Phase 4 on. */
  REDIS_QUEUE_URL: z.url(),

  /** Browser origins allowed to call the API, comma-separated. */
  CORS_ORIGINS: csv,
  /** Number of proxies in front of the API (load balancer = 1). Needed so rate limits see the real client IP. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),

  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),

  CACHE_TTL_LISTING_SECONDS: z.coerce.number().int().min(0).default(300),
  CACHE_TTL_SEARCH_SECONDS: z.coerce.number().int().min(0).default(60),

  /** Signs access tokens (HS256). Rotating it signs everyone out within ACCESS_TOKEN_TTL. */
  JWT_ACCESS_SECRET: secret,
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Keys the HMAC of stored OTP codes, so a database leak does not reveal live codes. */
  OTP_SECRET: secret,
  /** Secure cookies need HTTPS; off only for local http development. */
  COOKIE_SECURE: bool.optional(),

  /**
   * Off until Razorpay is wired in (Phase 6): bookings are confirmed at once, as the web app does today.
   * On: bookings start as pending_payment and hold the dates for BOOKING_HOLD_MINUTES.
   */
  BOOKING_REQUIRES_PAYMENT: bool.default(false),
  BOOKING_HOLD_MINUTES: z.coerce.number().int().min(5).max(60).default(15),

  /**
   * Temporary switch while SMTP is not set up: sign-up creates an already-confirmed account and sends no code, and
   * sign-in no longer asks for a confirmed email. Turn it off once email works.
   */
  AUTH_SKIP_EMAIL_VERIFICATION: bool.default(false),

  SMTP_HOST: z.string().default('127.0.0.1'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('StayNest <no-reply@staynest.local>'),
})

export type Env = z.infer<typeof schema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source)
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment configuration:\n${problems}`)
  }
  const env = result.data
  if (env.NODE_ENV === 'production') {
    for (const key of ['JWT_ACCESS_SECRET', 'OTP_SECRET'] as const) {
      if (/change-me|dev-only/i.test(env[key])) throw new Error(`${key} still has a development value; set a real secret.`)
    }
  }
  return env
}
