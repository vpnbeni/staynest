import { z } from 'zod'

/**
 * Every setting the API reads, validated once at start-up. A missing or malformed value stops the process with a
 * clear message instead of failing later on the first request that needs it.
 */
const csv = z
  .string()
  .default('')
  .transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean))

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
})

export type Env = z.infer<typeof schema>

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source)
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment configuration:\n${problems}`)
  }
  return result.data
}
