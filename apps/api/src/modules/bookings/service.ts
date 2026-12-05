import { randomUUID } from 'node:crypto'
import type { FastifyBaseLogger } from 'fastify'
import { z } from 'zod'
import {
  computeRefund,
  formatPrice,
  hoursUntilCheckIn,
  todayIn,
  type BookingDto,
  type CreateBookingBody,
} from '@staynest/shared'
import type { Jobs } from '../../jobs/producer'
import type { AttemptCounter } from '../../lib/attempts'
import type { Cache } from '../../lib/cache'
import * as emails from '../../lib/emails'
import type { Email } from '../../lib/mailer'
import { AppError, badRequest, conflict, notFound, unprocessable } from '../../lib/errors'
import { paiseToRupees } from '../../lib/money'
import { priceStay } from '../listings/pricing'
import { listingCacheKey, SEARCH_VERSION_KEY } from '../listings/service'
import type { BookingCursor, BookingRecord, BookingsRepository } from './repository'

export const BOOKING_RULES = {
  /** New bookings per guest per window: stops a script from holding every listing's calendar. */
  maxNewPerWindow: 10,
  windowSeconds: 10 * 60,
} as const

const DEFAULT_PAGE = 20

export interface BookingsServiceOptions {
  requiresPayment: boolean
  holdMinutes: number
  now?: () => Date
}

const cursorSchema = z.object({ createdAt: z.iso.datetime(), id: z.uuid() })

function encodeCursor(row: BookingRecord): string {
  return Buffer.from(JSON.stringify({ createdAt: row.createdAt.toISOString(), id: row.id })).toString('base64url')
}

function decodeCursor(raw: string): BookingCursor {
  try {
    const parsed = cursorSchema.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')))
    return { createdAt: new Date(parsed.createdAt), id: parsed.id }
  } catch {
    throw badRequest('INVALID_CURSOR', 'The cursor is not valid. Start again from the first page.')
  }
}

export class BookingsService {
  private readonly repo: BookingsRepository
  private readonly jobs: Jobs
  private readonly cache: Cache
  private readonly attempts: AttemptCounter
  private readonly log: FastifyBaseLogger
  private readonly opts: BookingsServiceOptions
  private readonly now: () => Date

  constructor(
    deps: { repo: BookingsRepository; jobs: Jobs; cache: Cache; attempts: AttemptCounter; log: FastifyBaseLogger },
    opts: BookingsServiceOptions,
  ) {
    this.repo = deps.repo
    this.jobs = deps.jobs
    this.cache = deps.cache
    this.attempts = deps.attempts
    this.log = deps.log
    this.opts = opts
    this.now = opts.now ?? (() => new Date())
  }

  /**
   * Books a stay. The same Idempotency-Key with the same details returns the original booking (replayed: true);
   * with different details it is refused. Prices are read fresh from the database, never from cache.
   */
  async create(guestId: string, input: CreateBookingBody, idempotencyKey: string): Promise<{ booking: BookingDto; replayed: boolean }> {
    const previous = await this.repo.findByIdempotencyKey(guestId, idempotencyKey)
    if (previous) return { booking: this.replay(previous, input), replayed: true }

    if ((await this.attempts.add(`bookings:${guestId}`, BOOKING_RULES.windowSeconds)) > BOOKING_RULES.maxNewPerWindow) {
      throw new AppError(429, 'TOO_MANY_BOOKINGS', 'Too many bookings in a short time. Try again in a few minutes.')
    }

    const listing = await this.repo.bookableListing(input.listingId)
    if (!listing) throw notFound('Listing')
    if (listing.hostId === guestId) throw unprocessable('OWN_LISTING', 'You cannot book your own listing.')

    const now = this.now()
    const blocked = await this.repo.taken(listing.id, input.checkIn, input.checkOut)
    const priced = priceStay(listing, input, blocked, todayIn(listing.timeZone, now))

    const pending = this.opts.requiresPayment
    const result = await this.repo.create({
      id: randomUUID(),
      listingId: listing.id,
      guestId,
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      guests: input.guests,
      nights: priced.nights,
      pricePerNightPaise: priced.pricePerNightPaise,
      totalPaise: priced.totalPaise,
      currency: listing.currency,
      status: pending ? 'pending_payment' : 'confirmed',
      holdExpiresAt: pending ? new Date(now.getTime() + this.opts.holdMinutes * 60_000) : null,
      confirmedAt: pending ? null : now,
      policy: listing.policy,
      idempotencyKey,
      createdAt: now,
    })

    if (!result.ok) {
      if (result.reason === 'dates_taken') {
        throw conflict('DATES_UNAVAILABLE', 'Someone just booked some of these dates. Pick other dates.')
      }
      // The same key arrived twice at once and the other request won: answer as a replay of it.
      const winner = await this.repo.findByIdempotencyKey(guestId, idempotencyKey)
      if (!winner) throw new AppError(500, 'INTERNAL_ERROR', 'Something went wrong on our side.')
      return { booking: this.replay(winner, input), replayed: true }
    }

    const booking = result.booking
    await this.calendarChanged(booking.listingId)
    if (booking.status === 'pending_payment' && booking.holdExpiresAt) {
      // If this fails, the periodic sweep still expires the hold within a few minutes.
      await this.jobs.scheduleHoldExpiry(booking.id, booking.holdExpiresAt).catch((error: unknown) => {
        this.log.error({ err: error, bookingId: booking.id }, 'could not schedule hold expiry')
      })
    } else {
      this.notify(booking, (to, name, summary) => emails.bookingConfirmed(to, name, summary))
    }
    return { booking: toBookingDto(booking), replayed: false }
  }

  async list(guestId: string, query: { limit?: number; cursor?: string }) {
    const limit = query.limit ?? DEFAULT_PAGE
    const rows = await this.repo.listForGuest(guestId, limit + 1, query.cursor ? decodeCursor(query.cursor) : undefined)
    const page = rows.slice(0, limit)
    const last = page.at(-1)
    return { items: page.map(toBookingDto), nextCursor: rows.length > limit && last ? encodeCursor(last) : null }
  }

  /** Someone else's booking answers 404, not 403, so ids can't be probed. */
  async get(guestId: string, id: string): Promise<BookingDto> {
    const booking = await this.repo.findForGuest(id, guestId)
    if (!booking) throw notFound('Booking')
    return toBookingDto(booking)
  }

  /**
   * Cancels and frees the dates. The refund follows the policy snapshot taken at booking time, counted in hours
   * until check-in at the listing's local check-in time. An unpaid booking has nothing to refund.
   * (Phase 6 queues the actual Razorpay refund here.)
   */
  async cancel(guestId: string, id: string, reason: string | undefined): Promise<BookingDto> {
    const booking = await this.repo.findForGuest(id, guestId)
    if (!booking) throw notFound('Booking')
    if (booking.status !== 'pending_payment' && booking.status !== 'confirmed') {
      throw conflict('NOT_CANCELLABLE', `This booking is already ${booking.status.replace('_', ' ')}.`)
    }
    const now = this.now()
    if (booking.checkOut <= todayIn(booking.timeZone, now)) throw conflict('NOT_CANCELLABLE', 'This stay has already ended.')

    const refund =
      booking.status === 'pending_payment'
        ? { refundPercent: 0, refundPaise: 0 }
        : computeRefund(booking.policy.tiers, booking.totalPaise, hoursUntilCheckIn(booking.checkIn, booking.checkInTime, booking.timeZone, now), 'guest')

    const cancelled = await this.repo.cancel(id, guestId, {
      cancelledAt: now,
      cancelledBy: 'guest',
      reason: reason || null,
      ...refund,
    })
    // Lost a race with another cancel or with hold expiry.
    if (!cancelled) throw conflict('NOT_CANCELLABLE', 'This booking can no longer be cancelled.')

    await this.calendarChanged(cancelled.listingId)
    const refundText = refund.refundPaise > 0 ? formatPrice(paiseToRupees(refund.refundPaise)) : null
    this.notify(cancelled, (to, name, summary) => emails.bookingCancelled(to, name, summary, refundText))
    return toBookingDto(cancelled)
  }

  // ── Used by the worker ──────────────────────────────────────────────────

  async expireHold(bookingId: string): Promise<boolean> {
    const expired = await this.repo.expireHold(bookingId, this.now())
    if (expired) await this.calendarChanged(expired.listingId)
    return Boolean(expired)
  }

  async sweep() {
    const result = await this.repo.sweep(this.now())
    if (result.expired.length) await this.cache.bump(SEARCH_VERSION_KEY)
    return result
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private replay(previous: BookingRecord, input: CreateBookingBody): BookingDto {
    const same =
      previous.listingId === input.listingId &&
      previous.checkIn === input.checkIn &&
      previous.checkOut === input.checkOut &&
      previous.guests === input.guests
    if (!same) {
      throw unprocessable('IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used for a different booking. Make a new key for a new booking.')
    }
    return toBookingDto(previous)
  }

  /** Search results that filter by dates are cached; a calendar change invalidates them. */
  private async calendarChanged(listingId: number) {
    await Promise.all([this.cache.bump(SEARCH_VERSION_KEY), this.cache.del(listingCacheKey(listingId))])
  }

  private notify(booking: BookingRecord, build: (to: string, name: string, summary: emails.BookingSummary) => Email) {
    const summary: emails.BookingSummary = {
      id: booking.id,
      listingTitle: booking.listingTitle,
      city: booking.city,
      checkIn: booking.checkIn,
      checkOut: booking.checkOut,
      nights: booking.nights,
      guests: booking.guests,
      total: formatPrice(paiseToRupees(booking.totalPaise)),
    }
    this.repo
      .guestContact(booking.guestId)
      .then((guest) => guest && this.jobs.sendEmail(build(guest.email, guest.name, summary)))
      .catch((error: unknown) => this.log.error({ err: error, bookingId: booking.id }, 'booking email could not be queued'))
  }
}

export function toBookingDto(b: BookingRecord): BookingDto {
  return {
    id: b.id,
    listingId: b.listingId,
    listingTitle: b.listingTitle,
    city: b.city,
    image: b.image,
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    guests: b.guests,
    nights: b.nights,
    pricePerNight: paiseToRupees(b.pricePerNightPaise),
    total: paiseToRupees(b.totalPaise),
    currency: b.currency,
    status: b.status,
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    cancellationPolicy: b.policy,
    cancellation:
      b.cancelledAt && b.cancelledBy
        ? {
            cancelledAt: b.cancelledAt.toISOString(),
            cancelledBy: b.cancelledBy,
            reason: b.cancellationReason,
            refundPercent: b.refundPercent ?? 0,
            refund: paiseToRupees(b.refundPaise ?? 0),
          }
        : null,
    createdAt: b.createdAt.toISOString(),
  }
}
