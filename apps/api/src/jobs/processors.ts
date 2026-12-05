import type { Mailer } from '../lib/mailer'
import type { BookingsService } from '../modules/bookings/service'
import type { BookingJob, EmailJob } from './contracts'

/**
 * What each job does, as plain functions so they are tested without Redis. Both must be safe to run twice:
 * BullMQ delivers at least once, so a job can repeat after a crash or a stalled worker.
 */

export const processEmail = (mailer: Mailer) => async (email: EmailJob) => {
  // A retry may re-send an email that actually went out; for transactional mail that is the right trade-off.
  await mailer.send(email)
}

export const processBookingJob = (bookings: BookingsService) => async (job: BookingJob) => {
  switch (job.kind) {
    case 'expire-hold':
      // A no-op if the booking was paid, cancelled or already expired in the meantime.
      return { expired: await bookings.expireHold(job.bookingId) }
    case 'sweep':
      return bookings.sweep()
  }
}
