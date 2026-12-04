import type { DateRange, ISODate } from '../types'

export function addDays(date: ISODate, days: number): ISODate {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

/** One month as calendar cells, weeks starting on Sunday. `null` cells pad the first week. */
export function monthGrid(year: number, month: number): (ISODate | null)[] {
  const firstWeekday = new Date(Date.UTC(year, month, 1)).getUTCDay()
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const cells: (ISODate | null)[] = Array(firstWeekday).fill(null)
  for (let day = 1; day <= daysInMonth; day++) {
    cells.push(new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10))
  }
  return cells
}

/** A night is booked if some range covers it. The check-out day itself is free. */
export function isNightBooked(night: ISODate, blocked: DateRange[]): boolean {
  return blocked.some((r) => r.from <= night && night < r.to)
}

/**
 * The latest check-out for a given check-in: the first booked night after it
 * (the guest leaves that morning). null means no limit.
 */
export function lastCheckoutFor(checkIn: ISODate, blocked: DateRange[]): ISODate | null {
  const next = blocked.map((r) => r.from).filter((from) => from > checkIn).sort()[0]
  return next ?? null
}
