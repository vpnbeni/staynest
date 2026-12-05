import { z } from 'zod'
import { isoDate, listingSummaryDto } from './schemas'

/** Request and response schemas for /v1/bookings and /v1/wishlist. Money in rupees, as everywhere in the API. */

export const BOOKING_STATUSES = ['pending_payment', 'confirmed', 'cancelled', 'expired', 'completed'] as const
export type BookingStatus = (typeof BOOKING_STATUSES)[number]

export const createBookingBody = z
  .strictObject({
    listingId: z.number().int().positive(),
    checkIn: isoDate,
    checkOut: isoDate,
    guests: z.number().int().min(1).max(50),
  })
  .refine((b) => b.checkOut > b.checkIn, { message: 'checkOut must be after checkIn', path: ['checkOut'] })
export type CreateBookingBody = z.infer<typeof createBookingBody>

/**
 * Required on POST /v1/bookings: a random id the client makes once per booking attempt (crypto.randomUUID()) and
 * reuses when it retries, so a retry after a timeout returns the same booking instead of making a second one.
 */
export const idempotencyHeaders = z.object({
  'idempotency-key': z.string().regex(/^[A-Za-z0-9_-]{8,100}$/, 'Send an Idempotency-Key header: 8–100 letters, digits, - or _'),
})

/** The body is optional: Fastify passes null when a POST has none. */
export const cancelBookingBody = z.strictObject({ reason: z.string().trim().max(500).optional() }).nullish()

export const bookingIdParams = z.strictObject({ id: z.uuid() })

export const bookingListQuery = z.strictObject({
  limit: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(1).max(50).optional()),
  cursor: z.string().max(200).optional(),
})

export const cancellationTierDto = z.object({ minHoursBeforeCheckIn: z.number().int(), refundPercent: z.number().int() })

/** A superset of the web app's Booking type. */
export const bookingDto = z.object({
  id: z.uuid(),
  listingId: z.number().int(),
  listingTitle: z.string(),
  city: z.string(),
  image: z.string().nullable(),
  checkIn: isoDate,
  checkOut: isoDate,
  guests: z.number().int(),
  nights: z.number().int(),
  pricePerNight: z.number(),
  total: z.number(),
  currency: z.string(),
  status: z.enum(BOOKING_STATUSES),
  /** For pending_payment: pay before this or the dates are released. */
  holdExpiresAt: z.string().nullable(),
  cancellationPolicy: z.object({
    code: z.string(),
    name: z.string(),
    description: z.string(),
    tiers: z.array(cancellationTierDto),
  }),
  cancellation: z
    .object({
      cancelledAt: z.string(),
      cancelledBy: z.enum(['guest', 'host', 'system']),
      reason: z.string().nullable(),
      refundPercent: z.number().int(),
      refund: z.number(),
    })
    .nullable(),
  createdAt: z.string(),
})
export type BookingDto = z.infer<typeof bookingDto>

export const bookingPage = z.object({ items: z.array(bookingDto), nextCursor: z.string().nullable() })

export const wishlistListingParams = z.strictObject({ listingId: z.coerce.number().int().positive().max(2_147_483_647) })

export const wishlistDto = z.object({
  items: z.array(z.object({ listingId: z.number().int(), addedAt: z.string(), listing: listingSummaryDto })),
})
export type WishlistDto = z.infer<typeof wishlistDto>

/** After sign-in, the web app sends the wishlist it kept in localStorage so nothing saved before sign-in is lost. */
export const wishlistMergeBody = z.strictObject({ listingIds: z.array(z.number().int().positive()).max(100) })
