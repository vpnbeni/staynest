import { describe, expect, it } from 'vitest'
import { computeRefund, DEFAULT_CANCELLATION_POLICIES, hoursUntilCheckIn } from './cancellation'
import { todayIn, zonedTimeToUtc } from './timezone'

const tiersOf = (code: string) => DEFAULT_CANCELLATION_POLICIES.find((p) => p.code === code)!.tiers

describe('computeRefund', () => {
  it('flexible: full refund at exactly 24 hours, nothing just under', () => {
    expect(computeRefund(tiersOf('flexible'), 10_000_00, 24, 'guest')).toEqual({ refundPercent: 100, refundPaise: 10_000_00 })
    expect(computeRefund(tiersOf('flexible'), 10_000_00, 23.99, 'guest').refundPercent).toBe(0)
  })

  it('moderate: 100% from 5 days, 50% from 24 hours', () => {
    expect(computeRefund(tiersOf('moderate'), 1000, 121, 'guest').refundPercent).toBe(100)
    expect(computeRefund(tiersOf('moderate'), 1000, 119, 'guest').refundPercent).toBe(50)
    expect(computeRefund(tiersOf('moderate'), 1000, 1, 'guest').refundPercent).toBe(0)
  })

  it('rounds the refund down to whole paise', () => {
    expect(computeRefund(tiersOf('moderate'), 1001, 50, 'guest').refundPaise).toBe(500)
  })

  it('gives nothing after check-in, even with a 0-hour tier', () => {
    expect(computeRefund([{ minHoursBeforeCheckIn: 0, refundPercent: 100 }], 1000, -1, 'guest').refundPercent).toBe(0)
  })

  it('always refunds in full when the host or the system cancels', () => {
    expect(computeRefund(tiersOf('strict'), 1000, -5, 'host').refundPaise).toBe(1000)
    expect(computeRefund(tiersOf('strict'), 1000, 1, 'system').refundPaise).toBe(1000)
  })
})

describe('time zones', () => {
  it('finds today in the listing time zone, not the server one', () => {
    // 20:00 UTC on 4 Dec is already 01:30 on 5 Dec in India.
    expect(todayIn('Asia/Kolkata', new Date('2026-12-04T20:00:00Z'))).toBe('2026-12-05')
    expect(todayIn('UTC', new Date('2026-12-04T20:00:00Z'))).toBe('2026-12-04')
  })

  it('converts a local check-in time to UTC, including across DST', () => {
    expect(zonedTimeToUtc('2026-12-21', '14:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-21T08:30:00.000Z')
    expect(zonedTimeToUtc('2026-07-01', '14:00', 'Europe/London').toISOString()).toBe('2026-07-01T13:00:00.000Z')
    expect(zonedTimeToUtc('2026-12-01', '14:00', 'Europe/London').toISOString()).toBe('2026-12-01T14:00:00.000Z')
  })

  it('counts hours until check-in at the listing check-in time', () => {
    const now = new Date('2026-12-20T08:30:00Z') // 14:00 IST on 20 Dec
    expect(hoursUntilCheckIn('2026-12-21', '14:00', 'Asia/Kolkata', now)).toBe(24)
  })
})
