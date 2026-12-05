import { sql } from 'drizzle-orm'
import { Redis } from 'ioredis'
import { buildApp } from './app'
import { loadEnv } from './config/env'
import { createDatabase } from './db/client'
import { RedisAttemptCounter } from './lib/attempts'
import { RedisCache } from './lib/cache'
import { BullMqJobs } from './jobs/producer'
import { PostgresAuthRepository } from './modules/auth/repository'
import { PostgresBookingsRepository } from './modules/bookings/repository'
import { PostgresWishlistRepository } from './modules/wishlist/repository'
import { PostgresListingsRepository } from './modules/listings/repository'

const env = loadEnv()
const database = createDatabase(env.DATABASE_URL, env.DATABASE_POOL_MAX)
// Fail fast instead of queueing commands while Redis is down; the cache and the rate limiter both fail open.
const redisCache = new Redis(env.REDIS_CACHE_URL, { maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false })
redisCache.on('error', () => {}) // reconnects on its own; failed commands are logged where they happen
// The queue Redis (noeviction). Producers fail fast when it is down rather than hanging the request.
const redisQueue = new Redis(env.REDIS_QUEUE_URL, { maxRetriesPerRequest: 1, connectTimeout: 2000, enableOfflineQueue: false })
redisQueue.on('error', () => {})
const jobs = new BullMqJobs(redisQueue)

const app = await buildApp(env, {
  listings: new PostgresListingsRepository(database.db),
  cache: (log) => new RedisCache(redisCache, log),
  auth: new PostgresAuthRepository(database.db),
  bookings: new PostgresBookingsRepository(database.db),
  wishlist: new PostgresWishlistRepository(database.db),
  jobs,
  attempts: (log) => new RedisAttemptCounter(redisCache, log),
  rateLimitRedis: redisCache,
  healthChecks: {
    postgres: () => database.db.execute(sql`select 1`),
    redis: () => redisCache.ping(),
    queue: () => redisQueue.ping(),
  },
})

app.addHook('onClose', async () => {
  await jobs.close()
  await Promise.allSettled([database.close(), redisCache.quit(), redisQueue.quit()])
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
