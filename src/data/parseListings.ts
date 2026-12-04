import type { DateRange, Listing } from '../types'
import { isValidISODate } from '../lib/dates'

export interface ParseResult {
  listings: Listing[]
  /** Human-readable notes about every record that was fixed or dropped. Logged, not shown to guests. */
  warnings: string[]
}

type Raw = Record<string, unknown>

const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Accepts 6800, "6800", "₹2,500", "2800 INR". Returns null for anything else or for non-positive values. */
export function parsePrice(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null
  if (typeof value === 'string') {
    const digits = value.replace(/[^\d.]/g, '')
    const n = Number(digits)
    return digits !== '' && Number.isFinite(n) && n > 0 ? n : null
  }
  return null
}

/** Accepts 4 or "4". Returns null if it is not a whole number of at least 1. */
export function parsePositiveInt(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.trim()) : value
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

function parseRating(value: unknown): number | null {
  return typeof value === 'number' && value >= 0 && value <= 5 ? value : null
}

function parseImages(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((v): v is string => typeof v === 'string' && /^https?:\/\//.test(v))
}

function parseStrings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []
}

/** Drops invalid ranges, sorts by check-in, and merges ranges that overlap or touch. */
export function normalizeRanges(value: unknown): DateRange[] {
  if (!Array.isArray(value)) return []
  const valid = value
    .filter(isObject)
    .map((r) => ({ from: r.from, to: r.to }))
    .filter((r): r is DateRange => isValidISODate(r.from) && isValidISODate(r.to) && r.from < r.to)
    .sort((a, b) => a.from.localeCompare(b.from))

  const merged: DateRange[] = []
  for (const range of valid) {
    const last = merged[merged.length - 1]
    if (last && range.from <= last.to) {
      if (range.to > last.to) last.to = range.to
    } else {
      merged.push({ ...range })
    }
  }
  return merged
}

/**
 * Turns the raw listings.json into clean Listing objects.
 * Rule of thumb: fix what can be fixed safely, drop what cannot, and record a warning either way.
 */
export function parseListings(raw: unknown): ParseResult {
  const warnings: string[] = []
  const rows = isObject(raw) && Array.isArray(raw.listings) ? raw.listings : null
  if (!rows) throw new Error('listings.json has no "listings" array')

  const seen = new Set<number>()
  const listings: Listing[] = []

  rows.forEach((row, index) => {
    if (!isObject(row)) {
      warnings.push(`Row ${index}: not an object, skipped`)
      return
    }
    const id = parsePositiveInt(row.id)
    const title = typeof row.title === 'string' ? row.title.trim() : ''
    if (id === null || title === '') {
      warnings.push(`Row ${index}: missing id or title, skipped`)
      return
    }
    if (seen.has(id)) {
      warnings.push(`Listing ${id}: duplicate id, kept the first one and skipped this copy`)
      return
    }
    seen.add(id)

    const pricePerNight = parsePrice(row.pricePerNight)
    if (pricePerNight === null) warnings.push(`Listing ${id}: unreadable price ${JSON.stringify(row.pricePerNight)}`)
    else if (typeof row.pricePerNight !== 'number') warnings.push(`Listing ${id}: price ${JSON.stringify(row.pricePerNight)} read as ${pricePerNight}`)

    const maxGuests = parsePositiveInt(row.maxGuests)
    if (maxGuests === null) warnings.push(`Listing ${id}: unreadable maxGuests, assumed 1`)

    const host = isObject(row.host) ? row.host : {}

    listings.push({
      id,
      title,
      city: typeof row.city === 'string' ? row.city : 'Unknown',
      type: typeof row.type === 'string' ? row.type : 'Stay',
      pricePerNight,
      maxGuests: maxGuests ?? 1,
      rating: parseRating(row.rating),
      reviewCount: parsePositiveInt(row.reviewCount) ?? 0,
      amenities: parseStrings(row.amenities),
      images: parseImages(row.images),
      host: {
        name: typeof host.name === 'string' ? host.name : 'Host',
        superhost: host.superhost === true,
      },
      bookedRanges: normalizeRanges(row.bookedRanges),
    })
  })

  return { listings, warnings }
}
