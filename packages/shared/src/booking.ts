import type { DateRange, ISODate, Listing } from './types'
import { isValidISODate, nightsBetween, rangesOverlap } from './dates'

export interface StayRequest {
  checkIn: ISODate
  checkOut: ISODate
  guests: number
}

export type StayCheck =
  | { ok: true; nights: number; total: number }
  | { ok: false; reason: string }

/**
 * Decides whether a stay can be booked, and its price.
 * `blocked` is every range already taken: the host's bookedRanges plus the guest's own bookings.
 * Pure function, so the rules are tested without React.
 */
export function checkStay(listing: Pick<Listing, 'pricePerNight' | 'maxGuests'>, stay: StayRequest, blocked: DateRange[], today: ISODate): StayCheck {
  if (listing.pricePerNight === null) return { ok: false, reason: 'This stay has no price yet, so it cannot be booked.' }
  if (!isValidISODate(stay.checkIn) || !isValidISODate(stay.checkOut)) return { ok: false, reason: 'Pick check-in and check-out dates.' }
  if (stay.checkIn < today) return { ok: false, reason: 'Check-in cannot be in the past.' }
  if (stay.checkOut <= stay.checkIn) return { ok: false, reason: 'Check-out must be after check-in.' }
  if (!Number.isInteger(stay.guests) || stay.guests < 1) return { ok: false, reason: 'Add at least one guest.' }
  if (stay.guests > listing.maxGuests) return { ok: false, reason: `This stay allows up to ${listing.maxGuests} guests.` }

  const request = { from: stay.checkIn, to: stay.checkOut }
  if (blocked.some((range) => rangesOverlap(request, range))) {
    return { ok: false, reason: 'Some of these dates are already booked.' }
  }

  const nights = nightsBetween(stay.checkIn, stay.checkOut)
  return { ok: true, nights, total: nights * listing.pricePerNight }
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })

export function formatPrice(amount: number): string {
  return inr.format(amount)
}
