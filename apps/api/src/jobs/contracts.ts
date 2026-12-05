import type { Email } from '../lib/mailer'

/**
 * Queue names and job payloads shared by the API (producer) and the worker (consumer).
 * Payloads stay small and JSON-only: ids, not whole records, so a job always acts on current data.
 */

export const QUEUES = {
  email: 'email',
  bookings: 'bookings',
} as const

export type EmailJob = Email

export type BookingJob =
  /** Expires one unpaid booking whose hold ran out (delayed job, scheduled at creation). */
  | { kind: 'expire-hold'; bookingId: string }
  /** Every few minutes: expire any hold a delayed job missed, and mark finished stays completed. */
  | { kind: 'sweep' }

export const SWEEP_EVERY_MS = 5 * 60 * 1000

/** BullMQ forbids ':' in custom job ids. */
export const holdJobId = (bookingId: string) => `expire-hold-${bookingId}`
