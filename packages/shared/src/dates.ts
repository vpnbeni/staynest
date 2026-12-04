import type { DateRange, ISODate } from './types'

const DAY_MS = 24 * 60 * 60 * 1000

/** Parses 'YYYY-MM-DD' as a UTC midnight timestamp, so time zones and DST never shift the day. */
function toUTC(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  // Rejects dates like 2026-02-31, which Date would roll over to March.
  return new Date(toUTC(value)).toISOString().slice(0, 10) === value
}

/** Today in the guest's local time zone. */
export function todayISO(now: Date = new Date()): ISODate {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function addDays(date: ISODate, days: number): ISODate {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

export function nightsBetween(checkIn: ISODate, checkOut: ISODate): number {
  return Math.round((toUTC(checkOut) - toUTC(checkIn)) / DAY_MS)
}

/** Check-out day is free for the next check-in, so ranges that only touch do not overlap. */
export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  return a.from < b.to && b.from < a.to
}

export function formatDate(date: ISODate): string {
  return new Date(toUTC(date)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
