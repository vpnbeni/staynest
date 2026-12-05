import { addDays, checkStay, type DateRange, type ISODate } from '@staynest/shared'
import { unprocessable } from '../../lib/errors'

/** Business limits on a stay, beyond checkStay's rules. */
export const MAX_NIGHTS = 90
export const MAX_DAYS_AHEAD = 365

export interface Stay {
  checkIn: ISODate
  checkOut: ISODate
  guests: number
}

/**
 * The one place a stay is judged and priced, used by both the quote and the booking so they can never disagree.
 * Runs the web app's own checkStay() rules, with `today` in the listing's time zone, then the server-only limits.
 * Throws a 422 with a readable reason, or returns the nights and the exact total in paise.
 */
export function priceStay(
  listing: { pricePerNightPaise: number | null; maxGuests: number },
  stay: Stay,
  blocked: DateRange[],
  today: ISODate,
): { nights: number; totalPaise: number; pricePerNightPaise: number } {
  const pricePerNight = listing.pricePerNightPaise === null ? null : listing.pricePerNightPaise / 100
  const result = checkStay({ pricePerNight, maxGuests: listing.maxGuests }, stay, blocked, today)
  if (!result.ok) throw unprocessable('STAY_NOT_BOOKABLE', result.reason)
  if (result.nights > MAX_NIGHTS) throw unprocessable('STAY_TOO_LONG', `A stay can be at most ${MAX_NIGHTS} nights.`)
  if (stay.checkIn > addDays(today, MAX_DAYS_AHEAD)) throw unprocessable('TOO_FAR_AHEAD', `Bookings open ${MAX_DAYS_AHEAD} days ahead.`)
  const pricePerNightPaise = listing.pricePerNightPaise!
  return { nights: result.nights, totalPaise: result.nights * pricePerNightPaise, pricePerNightPaise }
}
