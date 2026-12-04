import { describe, expect, it } from 'vitest'
import { checkStay } from './booking'
import type { Listing } from '../types'

const listing: Listing = {
  id: 1,
  title: 'Test stay',
  city: 'Goa',
  type: 'Villa',
  pricePerNight: 1000,
  maxGuests: 2,
  rating: null,
  reviewCount: 0,
  amenities: [],
  images: [],
  host: { name: 'A', superhost: false },
  bookedRanges: [],
}
const today = '2026-12-04'
const blocked = [{ from: '2026-12-21', to: '2026-12-25' }]

describe('checkStay', () => {
  it('prices a free stay by nights', () => {
    expect(checkStay(listing, { checkIn: '2026-12-10', checkOut: '2026-12-13', guests: 2 }, blocked, today)).toEqual({
      ok: true,
      nights: 3,
      total: 3000,
    })
  })
  it('allows check-in on the day a booking checks out', () => {
    expect(checkStay(listing, { checkIn: '2026-12-25', checkOut: '2026-12-27', guests: 1 }, blocked, today).ok).toBe(true)
  })
  it('allows check-out on the day a booking checks in', () => {
    expect(checkStay(listing, { checkIn: '2026-12-19', checkOut: '2026-12-21', guests: 1 }, blocked, today).ok).toBe(true)
  })
  it('rejects overlapping dates', () => {
    expect(checkStay(listing, { checkIn: '2026-12-20', checkOut: '2026-12-22', guests: 1 }, blocked, today).ok).toBe(false)
  })
  it('rejects past dates, reversed dates and too many guests', () => {
    expect(checkStay(listing, { checkIn: '2026-12-01', checkOut: '2026-12-05', guests: 1 }, [], today).ok).toBe(false)
    expect(checkStay(listing, { checkIn: '2026-12-10', checkOut: '2026-12-10', guests: 1 }, [], today).ok).toBe(false)
    expect(checkStay(listing, { checkIn: '2026-12-10', checkOut: '2026-12-12', guests: 3 }, [], today).ok).toBe(false)
  })
  it('rejects a listing with no price', () => {
    expect(checkStay({ ...listing, pricePerNight: null }, { checkIn: '2026-12-10', checkOut: '2026-12-12', guests: 1 }, [], today).ok).toBe(false)
  })
})
