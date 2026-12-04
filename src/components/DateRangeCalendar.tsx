import { useState } from 'react'
import type { DateRange, ISODate } from '../types'
import { isNightBooked, lastCheckoutFor, monthGrid } from '../lib/calendar'
import { formatDate, nightsBetween } from '../lib/dates'

export interface StayDates {
  checkIn: ISODate | ''
  checkOut: ISODate | ''
}

interface DateRangeCalendarProps extends StayDates {
  blocked: DateRange[]
  today: ISODate
  onChange: (dates: StayDates) => void
  /** How many months show side by side. */
  months?: number
}

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

/**
 * Range calendar. First click picks check-in, second picks check-out.
 * Past days and booked nights are crossed out. While picking check-out, days after the
 * next booking are disabled too, so a guest can never select a range that overlaps one.
 */
export function DateRangeCalendar({ checkIn, checkOut, blocked, today, onChange, months = 2 }: DateRangeCalendarProps) {
  const [offset, setOffset] = useState(0)
  const [todayYear, todayMonth] = today.split('-').map(Number)
  const choosingCheckout = checkIn !== '' && checkOut === ''
  const limit = choosingCheckout ? lastCheckoutFor(checkIn, blocked) : null

  const isDisabled = (day: ISODate): boolean => {
    if (day < today) return true
    if (choosingCheckout && day > checkIn) return limit !== null && day > limit
    return isNightBooked(day, blocked)
  }

  const select = (day: ISODate) => {
    if (choosingCheckout && day > checkIn) onChange({ checkIn, checkOut: day })
    else onChange({ checkIn: day, checkOut: '' })
  }

  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0
  const title = nights ? `${nights} ${nights === 1 ? 'night' : 'nights'}` : checkIn ? 'Select checkout date' : 'Select check-in date'
  const subtitle = nights ? `${formatDate(checkIn)} – ${formatDate(checkOut)}` : 'Crossed-out dates are already booked'

  return (
    <div className="calendar">
      <div className="calendar__head">
        <div>
          <h2>{title}</h2>
          <p className="muted">{subtitle}</p>
        </div>
        <button type="button" className="btn btn--ghost" disabled={!checkIn} onClick={() => onChange({ checkIn: '', checkOut: '' })}>
          Clear dates
        </button>
      </div>

      <div className="calendar__months">
        {Array.from({ length: months }, (_, i) => {
          const date = new Date(Date.UTC(todayYear, todayMonth - 1 + offset + i, 1))
          const year = date.getUTCFullYear()
          const month = date.getUTCMonth()
          const name = date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
          return (
            <section key={`${year}-${month}`} className="calendar__month">
              <div className="calendar__month-head">
                {i === 0 ? (
                  <button type="button" className="calendar__nav" aria-label="Previous month" disabled={offset === 0} onClick={() => setOffset((o) => o - 1)}>‹</button>
                ) : <span />}
                <h3>{name}</h3>
                {i === months - 1 ? (
                  <button type="button" className="calendar__nav" aria-label="Next month" onClick={() => setOffset((o) => o + 1)}>›</button>
                ) : <span />}
              </div>
              <div className="calendar__grid" role="grid" aria-label={name}>
                {WEEKDAYS.map((d, idx) => <span key={idx} className="calendar__weekday">{d}</span>)}
                {monthGrid(year, month).map((day, idx) => {
                  if (!day) return <span key={`pad-${idx}`} />
                  const disabled = isDisabled(day)
                  const isEdge = day === checkIn || day === checkOut
                  const inRange = checkIn && checkOut && day > checkIn && day < checkOut
                  const classes = [
                    'calendar__day',
                    disabled && 'is-disabled',
                    isEdge && 'is-selected',
                    inRange && 'is-in-range',
                    day === checkIn && checkOut && 'is-range-start',
                    day === checkOut && 'is-range-end',
                  ].filter(Boolean).join(' ')
                  return (
                    <button
                      key={day}
                      type="button"
                      className={classes}
                      disabled={disabled}
                      aria-pressed={isEdge}
                      aria-label={formatDate(day)}
                      onClick={() => select(day)}
                    >
                      <span>{Number(day.slice(8))}</span>
                    </button>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}
