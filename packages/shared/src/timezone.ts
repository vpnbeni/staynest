import type { ISODate } from './types'

/**
 * Server-side "today" and wall-clock helpers. The browser uses the guest's own clock (dates.todayISO);
 * the API must decide in the listing's time zone, so a guest in another zone cannot book "yesterday".
 */

/** Today's date in an IANA time zone, e.g. todayIn('Asia/Kolkata'). */
export function todayIn(timeZone: string, now: Date = new Date()): ISODate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** How far `timeZone`'s wall clock is ahead of UTC at `instant`, in ms. */
function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant))
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return wall - Math.floor(instant / 1000) * 1000
}

/** The UTC instant of a local date and 'HH:MM' time in `timeZone`. Handles DST by re-checking the offset. */
export function zonedTimeToUtc(date: ISODate, time: string, timeZone: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = Date.UTC(y, m - 1, d, hh, mm)
  let instant = guess - offsetAt(guess, timeZone)
  const corrected = offsetAt(instant, timeZone)
  instant = guess - corrected
  return new Date(instant)
}
