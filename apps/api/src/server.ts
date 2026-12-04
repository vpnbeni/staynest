import { sql } from 'drizzle-orm'
import { Redis } from 'ioredis'
import { buildApp } from './app'
import { loadEnv } from './config/env'
import { createDatabase } from './db/client'
import { RedisAttemptCounter } from './lib/attempts'
import { RedisCache } from './lib/cache'
import { SmtpMailer } from './lib/mailer'
import { PostgresAuthRepository } from './modules/auth/repository'
import { PostgresListingsRepository } from './modules/listings/repository'

const env = loadEnv()
const database = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX)
// Fail fast instead of queueing commands while Redis is down; the cache and the rate limiter both fail open.
const redisCache = new Redis(env.REDIS_CACHE_URL, { maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false })
redisCache.on('error', () => {}) // reconnects on its own; failed commands are logged where they happen
const mailer = new SmtpMailer({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  user: env.SMTP_USER,
  pass: env.SMTP_PASS,
  from: env.MAIL_FROM,
})

const app = await buildApp(env, {
  listings: new PostgresListingsRepository(database.db),
  cache: (log) => new RedisCache(redisCache, log),
  auth: new PostgresAuthRepository(database.db),
  mailer,
  attempts: (log) => new RedisAttemptCounter(redisCache, log),
  rateLimitRedis: redisCache,
  healthChecks: {
    postgres: () => database.db.execute(sql`select 1`),
    redis: () => redisCache.ping(),
  },
})

app.addHook('onClose', async () => {
  mailer.close()
  await Promise.allSettled([database.close(), redisCache.quit()])
})

// Graceful shutdown: stop accepting connections, let in-flight requests finish, then close pools.
let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return
    closing = true
    app.log.info({ signal }, 'shutting down')
    const force = setTimeout(() => process.exit(1), 10_000)
    force.unref()
    app.close().then(
      () => process.exit(0),
      (error) => {
        app.log.error({ err: error }, 'error during shutdown')
        process.exit(1)
      },
    )
  })
}

try {
  await app.listen({ host: env.HOST, port: env.PORT })
} catch (error) {
  app.log.fatal({ err: error }, 'could not start')
  await app.close()
  process.exit(1)
}
