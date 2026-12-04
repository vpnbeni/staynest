import type { ISODate } from './types'
import { zonedTimeToUtc } from './timezone'

/** One refund step: cancel at least `minHoursBeforeCheckIn` hours before check-in and get `refundPercent` back. */
export interface CancellationTier {
  minHoursBeforeCheckIn: number
  refundPercent: number
}

export interface CancellationPolicy {
  code: string
  name: string
  description: string
  tiers: CancellationTier[]
}

export type CancelledBy = 'guest' | 'host' | 'system'

/**
 * The policies every listing chooses from. The seed script writes these to the database; a booking stores a
 * snapshot of its policy, so editing a policy later never changes the refund on an existing booking.
 */
export const DEFAULT_CANCELLATION_POLICIES: CancellationPolicy[] = [
  {
    code: 'flexible',
    name: 'Flexible',
    description: 'Full refund up to 24 hours before check-in. No refund after that.',
    tiers: [{ minHoursBeforeCheckIn: 24, refundPercent: 100 }],
  },
  {
    code: 'moderate',
    name: 'Moderate',
    description: 'Full refund up to 5 days before check-in, 50% up to 24 hours before. No refund after that.',
    tiers: [
      { minHoursBeforeCheckIn: 120, refundPercent: 100 },
      { minHoursBeforeCheckIn: 24, refundPercent: 50 },
    ],
  },
  {
    code: 'strict',
    name: 'Strict',
    description: 'Full refund up to 14 days before check-in, 50% up to 7 days before. No refund after that.',
    tiers: [
      { minHoursBeforeCheckIn: 336, refundPercent: 100 },
      { minHoursBeforeCheckIn: 168, refundPercent: 50 },
    ],
  },
]

/** Hours from `now` until check-in, which happens at `checkInTime` ('HH:MM') in the listing's time zone. Negative once check-in has passed. */
export function hoursUntilCheckIn(checkIn: ISODate, checkInTime: string, timeZone: string, now: Date = new Date()): number {
  return (zonedTimeToUtc(checkIn, checkInTime, timeZone).getTime() - now.getTime()) / 3_600_000
}

/**
 * The refund for a cancellation, in paise (integer, rounded down).
 * A host or system cancellation always refunds in full; a guest gets the best tier they still qualify for.
 */
export function computeRefund(
  tiers: CancellationTier[],
  totalPaise: number,
  hoursBeforeCheckIn: number,
  cancelledBy: CancelledBy,
): { refundPercent: number; refundPaise: number } {
  let refundPercent = 0
  if (cancelledBy !== 'guest') {
    refundPercent = 100
  } else if (hoursBeforeCheckIn >= 0) {
    for (const tier of tiers) {
      if (hoursBeforeCheckIn >= tier.minHoursBeforeCheckIn && tier.refundPercent > refundPercent) refundPercent = tier.refundPercent
    }
  }
  return { refundPercent, refundPaise: Math.floor((totalPaise * refundPercent) / 100) }
}
