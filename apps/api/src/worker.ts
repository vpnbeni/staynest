import { Worker } from 'bullmq'
import { Redis } from 'ioredis'
import pino from 'pino'
import { loadEnv } from './config/env'
import { createDatabase } from './db/client'
import { QUEUES, SWEEP_EVERY_MS, type BookingJob, type EmailJob } from './jobs/contracts'
import { processBookingJob, processEmail } from './jobs/processors'
import { BullMqJobs } from './jobs/producer'
import { RedisAttemptCounter } from './lib/attempts'
import { RedisCache } from './lib/cache'
import { SmtpMailer } from './lib/mailer'
import { PostgresBookingsRepository } from './modules/bookings/repository'
import { BookingsService } from './modules/bookings/service'

/**
 * The background worker: a separate process from the API, scaled on its own (run more copies for more throughput;
 * BullMQ hands each job to exactly one of them). It sends emails and expires unpaid holds.
 */

const env = loadEnv()
const log = pino({
  level: env.LOG_LEVEL,
  ...(env.NODE_ENV === 'development' ? { transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss' } } } : {}),
}).child({ service: 'worker' })

const database = createDatabase(env.DATABASE_URL, 5)
// Workers block on Redis waiting for jobs, so BullMQ requires maxRetriesPerRequest: null on their connection.
const workerRedis = new Redis(env.REDIS_QUEUE_URL, { maxRetriesPerRequest: null })
const producerRedis = new Redis(env.REDIS_QUEUE_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
const cacheRedis = new Redis(env.REDIS_CACHE_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false })
for (const r of [workerRedis, producerRedis, cacheRedis]) r.on('error', (error) => log.warn({ err: error }, 'redis connection error'))

const mailer = new SmtpMailer({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  secure: env.SMTP_SECURE,
  user: env.SMTP_USER,
  pass: env.SMTP_PASS,
  from: env.MAIL_FROM,
})
const jobs = new BullMqJobs(producerRedis)
const bookings = new BookingsService(
  {
    repo: new PostgresBookingsRepository(database.db),
    jobs,
    cache: new RedisCache(cacheRedis, log),
    attempts: new RedisAttemptCounter(cacheRedis, log),
    log,
  },
  { requiresPayment: env.BOOKING_REQUIRES_PAYMENT, holdMinutes: env.BOOKING_HOLD_MINUTES },
)

const sendEmail = processEmail(mailer)
const handleBooking = processBookingJob(bookings)

const workers = [
  new Worker<EmailJob>(QUEUES.email, (job) => sendEmail(job.data), { connection: workerRedis, concurrency: 5 }),
  new Worker<BookingJob>(QUEUES.bookings, (job) => handleBooking(job.data), { connection: workerRedis, concurrency: 5 }),
]
for (const worker of workers) {
  worker.on('completed', (job, result) => log.debug({ queue: worker.name, jobId: job.id, result }, 'job done'))
  // Never log the email body: it holds sign-in codes.
  worker.on('failed', (job, error) =>
    log.error({ queue: worker.name, jobId: job?.id, name: job?.name, attempt: job?.attemptsMade, err: error }, 'job failed'),
  )
  worker.on('error', (error) => log.error({ queue: worker.name, err: error }, 'worker error'))
}

// One schedule shared by every worker copy: upserting it is idempotent.
await jobs.bookings.upsertJobScheduler('sweep', { every: SWEEP_EVERY_MS }, { name: 'sweep', data: { kind: 'sweep' } })
log.info({ queues: Object.values(QUEUES) }, 'worker started')

// Graceful shutdown: finish the jobs in hand, take no new ones, then close connections.
let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return
    closing = true
    log.info({ signal }, 'worker shutting down')
    const force = setTimeout(() => process.exit(1), 30_000)
    force.unref()
    await Promise.allSettled(workers.map((w) => w.close()))
    await jobs.close()
    mailer.close()
    await Promise.allSettled([database.close(), workerRedis.quit(), producerRedis.quit(), cacheRedis.quit()])
    process.exit(0)
  })
}
