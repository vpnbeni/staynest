import { z } from 'zod'
import { isValidISODate } from './dates'

/**
 * The API contract. The server validates every request with these schemas and serializes every response
 * through them; the frontend can import the same schemas and inferred types.
 *
 * Money in the API is in rupees (the same units the UI shows). The database stores integer paise.
 */

/** Query strings send '' for a cleared field; treat that as "not given". */
const optional = <T extends z.ZodType>(schema: T) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional())

export const isoDate = z.string().refine(isValidISODate, { message: 'Expected a real date as YYYY-MM-DD' })

export const dateRange = z.object({ from: isoDate, to: isoDate })

export const SORT_KEYS = ['recommended', 'price-asc', 'price-desc', 'rating'] as const
export type SortKey = (typeof SORT_KEYS)[number]

export const listingSearchQuery = z
  .strictObject({
    q: optional(z.string().trim().max(100)),
    type: optional(z.string().trim().max(50)),
    guests: optional(z.coerce.number().int().min(1).max(50)),
    checkIn: optional(isoDate),
    checkOut: optional(isoDate),
    sort: optional(z.enum(SORT_KEYS)),
    limit: optional(z.coerce.number().int().min(1).max(50)),
    cursor: optional(z.string().max(200)),
  })
  .refine((q) => (q.checkIn === undefined) === (q.checkOut === undefined), {
    message: 'Give both checkIn and checkOut, or neither',
    path: ['checkOut'],
  })
  .refine((q) => !q.checkIn || !q.checkOut || q.checkOut > q.checkIn, {
    message: 'checkOut must be after checkIn',
    path: ['checkOut'],
  })
export type ListingSearchQuery = z.infer<typeof listingSearchQuery>

export const listingIdParams = z.strictObject({ id: z.coerce.number().int().positive().max(2_147_483_647) })

export const availabilityQuery = z
  .strictObject({ from: isoDate, to: isoDate })
  .refine((q) => q.to > q.from, { message: 'to must be after from', path: ['to'] })

export const quoteQuery = z.strictObject({
  checkIn: isoDate,
  checkOut: isoDate,
  guests: z.coerce.number().int().min(1).max(50),
})

export const cancellationPolicySummary = z.object({
  code: z.string(),
  name: z.string(),
  description: z.string(),
})

/** Same shape as the frontend's Listing type, plus currency and cancellation policy. */
export const listingDto = z.object({
  id: z.number().int(),
  title: z.string(),
  city: z.string(),
  type: z.string(),
  pricePerNight: z.number().nullable(),
  currency: z.string(),
  maxGuests: z.number().int(),
  rating: z.number().nullable(),
  reviewCount: z.number().int(),
  amenities: z.array(z.string()),
  images: z.array(z.string()),
  host: z.object({ name: z.string(), superhost: z.boolean() }),
  /** Dates nobody can book from today on: other guests' bookings and host blocks, merged. Never says who booked. */
  bookedRanges: z.array(dateRange),
  cancellationPolicy: cancellationPolicySummary,
})
export type ListingDto = z.infer<typeof listingDto>

/** A listing in a list (search results, wishlist): everything but the calendar. */
export const listingSummaryDto = listingDto.omit({ bookedRanges: true })
export type ListingSummaryDto = z.infer<typeof listingSummaryDto>

export const listingPage = z.object({
  items: z.array(listingSummaryDto),
  nextCursor: z.string().nullable(),
})
export type ListingPage = z.infer<typeof listingPage>

export const listingFacets = z.object({ types: z.array(z.string()), cities: z.array(z.string()) })

export const availabilityDto = z.object({
  listingId: z.number().int(),
  from: isoDate,
  to: isoDate,
  unavailable: z.array(dateRange),
})

export const quoteDto = z.object({
  listingId: z.number().int(),
  checkIn: isoDate,
  checkOut: isoDate,
  guests: z.number().int(),
  nights: z.number().int(),
  pricePerNight: z.number(),
  total: z.number(),
  currency: z.string(),
  cancellationPolicy: cancellationPolicySummary,
})
export type QuoteDto = z.infer<typeof quoteDto>

/** Every error response has this shape. `code` is stable for the frontend to switch on; `message` is for people. */
export const errorDto = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
})
export type ErrorDto = z.infer<typeof errorDto>
