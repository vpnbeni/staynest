import { describe, expect, it } from 'vitest'
import { normalizeRanges, parseListings, parsePrice } from './parseListings'
import raw from '../../../src/data/listings.json'

describe('parsePrice', () => {
  it('reads numbers and formatted strings', () => {
    expect(parsePrice(6800)).toBe(6800)
    expect(parsePrice('₹2,500')).toBe(2500)
    expect(parsePrice('2800 INR')).toBe(2800)
  })
  it('returns null for missing or bad values', () => {
    expect(parsePrice(null)).toBeNull()
    expect(parsePrice('free')).toBeNull()
    expect(parsePrice(-5)).toBeNull()
  })
})

describe('normalizeRanges', () => {
  it('sorts, merges overlaps and drops invalid ranges', () => {
    expect(
      normalizeRanges([
        { from: '2026-12-22', to: '2026-12-26' },
        { from: '2026-12-20', to: '2026-12-23' },
        { from: '2026-12-11', to: '2026-12-13' },
        { from: '2026-12-11', to: '2026-12-13' },
        { from: '2026-12-15', to: '2026-12-14' },
        { from: 'soon', to: '2026-12-14' },
      ]),
    ).toEqual([
      { from: '2026-12-11', to: '2026-12-13' },
      { from: '2026-12-20', to: '2026-12-26' },
    ])
  })
})

describe('parseListings on the real file', () => {
  const { listings, warnings } = parseListings(raw)
  const byId = (id: number) => listings.find((l) => l.id === id)!

  it('keeps one listing per id', () => {
    expect(listings).toHaveLength(30)
    expect(byId(12).pricePerNight).toBe(2200)
    expect(warnings.some((w) => w.includes('duplicate'))).toBe(true)
  })
  it('cleans messy fields', () => {
    expect(byId(3).pricePerNight).toBe(2500)
    expect(byId(7).maxGuests).toBe(4)
    expect(byId(15).pricePerNight).toBeNull()
    expect(byId(4).rating).toBeNull()
    expect(byId(21).reviewCount).toBe(0)
    expect(byId(11).images).toEqual([])
  })
  it('throws when the file has no listings array', () => {
    expect(() => parseListings({})).toThrow()
  })
})
