import { Queue, type JobsOptions } from 'bullmq'
import type { Redis } from 'ioredis'
import type { Email } from '../lib/mailer'
import { holdJobId, QUEUES, type BookingJob, type EmailJob } from './contracts'

/** What the API asks the worker to do. Services depend on this; tests use MemoryJobs. */
export interface Jobs {
  sendEmail(email: Email): Promise<void>
  scheduleHoldExpiry(bookingId: string, at: Date): Promise<void>
}

/** Completed jobs are kept briefly for debugging; failed ones for a week so they can be inspected and retried. */
const keep: Pick<JobsOptions, 'removeOnComplete' | 'removeOnFail'> = {
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
}

export class BullMqJobs implements Jobs {
  readonly email: Queue<EmailJob>
  readonly bookings: Queue<BookingJob>

  constructor(connection: Redis) {
    this.email = new Queue<EmailJob>(QUEUES.email, {
      connection,
      // A mail server outage is retried for about 30 minutes before the job is parked as failed.
      defaultJobOptions: { attempts: 6, backoff: { type: 'exponential', delay: 30_000 }, ...keep },
    })
    this.bookings = new Queue<BookingJob>(QUEUES.bookings, {
      connection,
      defaultJobOptions: { attempts: 5, backoff: { type: 'exponential', delay: 10_000 }, ...keep },
    })
  }

  async sendEmail(email: Email) {
    await this.email.add('send', email)
  }

  async scheduleHoldExpiry(bookingId: string, at: Date) {
    // The fixed job id makes a retried booking request schedule it only once.
    await this.bookings.add('expire-hold', { kind: 'expire-hold', bookingId }, { jobId: holdJobId(bookingId), delay: Math.max(0, at.getTime() - Date.now()) })
  }

  async close() {
    await Promise.allSettled([this.email.close(), this.bookings.close()])
  }
}

export class MemoryJobs implements Jobs {
  readonly sent: Email[] = []
  readonly holds: { bookingId: string; at: Date }[] = []

  async sendEmail(email: Email) {
    this.sent.push(email)
  }

  async scheduleHoldExpiry(bookingId: string, at: Date) {
    this.holds.push({ bookingId, at })
  }

  lastTo(address: string): Email | undefined {
    return this.sent.filter((e) => e.to === address).at(-1)
  }
}
