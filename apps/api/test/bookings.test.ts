import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BookingDto, ListingDto, ListingPage } from '@staynest/shared'
import { processBookingJob, processEmail } from '../src/jobs/processors'
import { MemoryAttemptCounter } from '../src/lib/attempts'
import { MemoryMailer } from '../src/lib/mailer'
import { BookingsService } from '../src/modules/bookings/service'
import { NOW, testApp } from './helpers'

type Built = Awaited<ReturnType<typeof testApp>>
let built: Built | undefined
let clock = NOW

async function setup(env: Parameters<typeof testApp>[1] = {}) {
  clock = NOW
  built = await testApp({ now: () => clock }, env)
  return built
}
const advanceHours = (hours: number) => (clock = new Date(clock.getTime() + hours * 3_600_000))

afterEach(async () => {
  await built?.app.close()
  built = undefined
})

/** A verified account and a bearer header for it. */
async function guest(b: Built, email = 'asha@example.com') {
  const user = (await b.authRepo.createUser({ email, name: 'Asha', passwordHash: 'unused' }))!
  await b.authRepo.markEmailVerified(user.id, NOW)
  return { user, auth: { authorization: `Bearer ${b.app.jwt.sign({ sub: user.id, role: 'guest' })}` } }
}

let keyCounter = 0
const newKey = () => `test-key-${++keyCounter}-${Math.random().toString(36).slice(2, 10)}`

function book(b: Built, auth: Record<string, string>, body: object, key = newKey()) {
  return b.app.inject({ method: 'POST', url: '/v1/bookings', headers: { ...auth, 'idempotency-key': key }, payload: body })
}

const stay = (listingId: number, checkIn: string, checkOut: string, guests = 2) => ({ listingId, checkIn, checkOut, guests })

describe('POST /v1/bookings', () => {
  it('books a free stay at the current price, under a snapshot of the cancellation policy', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const res = await book(b, auth, stay(1, '2026-12-10', '2026-12-13'))
    expect(res.statusCode, res.body).toBe(201)
    const booking = res.json<BookingDto>()
    expect(booking).toMatchObject({
      listingId: 1,
      listingTitle: 'Riverside Treehouse in Coorg',
      nights: 3,
      pricePerNight: 6800,
      total: 20400,
      currency: 'INR',
      status: 'confirmed',
      holdExpiresAt: null,
      cancellation: null,
      cancellationPolicy: { code: 'moderate', tiers: [{ minHoursBeforeCheckIn: 120, refundPercent: 100 }, { minHoursBeforeCheckIn: 24, refundPercent: 50 }] },
    })
    expect(b.jobs.lastTo('asha@example.com')?.subject).toBe('Booked: Riverside Treehouse in Coorg, 2026-12-10')

    // The nights are now taken for everyone.
    const listing = (await b.app.inject({ url: '/v1/listings/1' })).json<ListingDto>()
    expect(listing.bookedRanges).toContainEqual({ from: '2026-12-10', to: '2026-12-13' })
    const other = await guest(b, 'ravi@example.com')
    const clash = await book(b, other.auth, stay(1, '2026-12-12', '2026-12-14'))
    expect(clash.statusCode).toBe(422)
    expect(clash.json().error.message).toContain('already booked')
  })

  it('returns the same booking when a request is retried with the same Idempotency-Key', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const key = newKey()
    const first = await book(b, auth, stay(1, '2026-12-10', '2026-12-13'), key)
    const retry = await book(b, auth, stay(1, '2026-12-10', '2026-12-13'), key)
    expect(retry.statusCode).toBe(200)
    expect(retry.headers['idempotent-replayed']).toBe('true')
    expect(retry.json().id).toBe(first.json().id)
    expect(b.bookingsRepo.rows).toHaveLength(1)

    const misuse = await book(b, auth, stay(1, '2026-12-20', '2026-12-21'), key)
    expect(misuse.statusCode).toBe(422)
    expect(misuse.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED')
  })

  it('requires an Idempotency-Key and a bearer token', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const noKey = await b.app.inject({ method: 'POST', url: '/v1/bookings', headers: auth, payload: stay(1, '2026-12-10', '2026-12-13') })
    expect(noKey.statusCode).toBe(400)
    expect(noKey.json().error.details[0]).toMatchObject({ in: 'headers', field: 'idempotency-key' })
    expect((await book(b, {}, stay(1, '2026-12-10', '2026-12-13'))).statusCode).toBe(401)
  })

  it('answers 409 when another guest wins the race for the same nights', async () => {
    const b = await setup()
    const asha = await guest(b)
    const ravi = await guest(b, 'ravi@example.com')
    // Both pass the availability check before either has written: only the database constraint can decide.
    const taken = vi.spyOn(b.bookingsRepo, 'taken').mockResolvedValue([])
    expect((await book(b, asha.auth, stay(1, '2026-12-10', '2026-12-13'))).statusCode).toBe(201)
    const loser = await book(b, ravi.auth, stay(1, '2026-12-11', '2026-12-12'))
    taken.mockRestore()
    expect(loser.statusCode).toBe(409)
    expect(loser.json().error.code).toBe('DATES_UNAVAILABLE')
  })

  it.each([
    ['a past check-in', stay(1, '2026-12-01', '2026-12-03'), 422, 'STAY_NOT_BOOKABLE'],
    ['too many guests', stay(1, '2026-12-10', '2026-12-12', 7), 422, 'STAY_NOT_BOOKABLE'],
    ['a listing without a price', stay(15, '2026-12-10', '2026-12-12'), 422, 'STAY_NOT_BOOKABLE'],
    ['an unknown listing', stay(9999, '2026-12-10', '2026-12-12'), 404, 'NOT_FOUND'],
    ['check-out before check-in', stay(1, '2026-12-12', '2026-12-10'), 400, 'VALIDATION_ERROR'],
    ['an extra field', { ...stay(1, '2026-12-10', '2026-12-12'), total: 1 }, 400, 'VALIDATION_ERROR'],
  ])('refuses %s', async (_name, body, status, code) => {
    const b = await setup()
    const { auth } = await guest(b)
    const res = await book(b, auth, body)
    expect(res.statusCode).toBe(status)
    expect(res.json().error.code).toBe(code)
    expect(b.bookingsRepo.rows).toHaveLength(0)
  })

  it('does not let a host book their own listing', async () => {
    const b = await setup()
    const { user, auth } = await guest(b)
    const real = b.bookingsRepo.bookableListing.bind(b.bookingsRepo)
    vi.spyOn(b.bookingsRepo, 'bookableListing').mockImplementation(async (id) => ({ ...(await real(id))!, hostId: user.id }))
    expect((await book(b, auth, stay(1, '2026-12-10', '2026-12-12'))).json().error.code).toBe('OWN_LISTING')
  })

  it('limits how many bookings one guest can make in a short time', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const codes: number[] = []
    for (let i = 0; i < 11; i++) {
      const day = String(10 + i).padStart(2, '0')
      codes.push((await book(b, auth, stay(2, `2027-02-${day}`, `2027-02-${String(11 + i).padStart(2, '0')}`))).statusCode)
    }
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true)
    expect(codes[10]).toBe(429)
  })

  it('drops cached searches that filtered on the booked dates', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const search = async () =>
      (await b.app.inject({ url: '/v1/listings?limit=50&checkIn=2027-03-01&checkOut=2027-03-03' })).json<ListingPage>().items.map((l) => l.id)
    expect(await search()).toContain(2)
    await book(b, auth, stay(2, '2027-03-02', '2027-03-04'))
    expect(await search()).not.toContain(2)
  })
})

describe('reading bookings', () => {
  it('lists my bookings newest first, a page at a time, and never anyone else’s', async () => {
    const b = await setup()
    const asha = await guest(b)
    const ravi = await guest(b, 'ravi@example.com')
    for (const [i, listingId] of [1, 2, 3].entries()) {
      clock = new Date(NOW.getTime() + i * 60_000)
      await book(b, asha.auth, stay(listingId, '2026-12-10', '2026-12-11', 1))
    }
    await book(b, ravi.auth, stay(4, '2026-12-10', '2026-12-11', 1))

    const first = (await b.app.inject({ url: '/v1/bookings?limit=2', headers: asha.auth })).json()
    expect(first.items.map((i: BookingDto) => i.listingId)).toEqual([3, 2])
    const second = (await b.app.inject({ url: `/v1/bookings?limit=2&cursor=${first.nextCursor}`, headers: asha.auth })).json()
    expect(second.items.map((i: BookingDto) => i.listingId)).toEqual([1])
    expect(second.nextCursor).toBeNull()

    const ravisBooking = b.bookingsRepo.rows.find((r) => r.listingId === 4)!
    expect((await b.app.inject({ url: `/v1/bookings/${ravisBooking.id}`, headers: asha.auth })).statusCode).toBe(404)
    expect((await b.app.inject({ url: `/v1/bookings/${ravisBooking.id}`, headers: ravi.auth })).statusCode).toBe(200)
    expect((await b.app.inject({ url: '/v1/bookings/not-a-uuid', headers: asha.auth })).statusCode).toBe(400)
  })
})

describe('POST /v1/bookings/:id/cancel', () => {
  const cancel = (b: Built, auth: Record<string, string>, id: string, payload?: object) =>
    b.app.inject({ method: 'POST', url: `/v1/bookings/${id}/cancel`, headers: auth, ...(payload ? { payload } : {}) })

  it.each([
    // Listing 1 is "moderate": 100% from 5 days before check-in, 50% from 24 hours. Now is 4 Dec, 10:00 in India.
    // (Listing 1 is already taken 21–25 Dec.)
    ['more than 5 days ahead', '2026-12-15', '2026-12-17', 100, 13600],
    ['2 days ahead', '2026-12-06', '2026-12-08', 50, 6800],
    ['the same day', '2026-12-04', '2026-12-06', 0, 0],
  ])('refunds by the policy when cancelling %s', async (_name, checkIn, checkOut, percent, refund) => {
    const b = await setup()
    const { auth } = await guest(b)
    const booking = (await book(b, auth, stay(1, checkIn, checkOut))).json<BookingDto>()
    const res = await cancel(b, auth, booking.id, { reason: 'Plans changed' })
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json<BookingDto>()).toMatchObject({
      status: 'cancelled',
      cancellation: { cancelledBy: 'guest', reason: 'Plans changed', refundPercent: percent, refund },
    })
    expect(b.jobs.lastTo('asha@example.com')?.text).toContain(refund ? `₹${refund.toLocaleString('en-IN')}` : 'No refund')
  })

  it('frees the nights, and cannot be cancelled twice', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const booking = (await book(b, auth, stay(1, '2026-12-10', '2026-12-13'))).json<BookingDto>()
    const first = await cancel(b, auth, booking.id) // no body at all: the reason is optional
    expect(first.statusCode, first.body).toBe(200)
    expect((await book(b, auth, stay(1, '2026-12-10', '2026-12-13'))).statusCode).toBe(201)
    const again = await cancel(b, auth, booking.id)
    expect(again.statusCode).toBe(409)
    expect(again.json().error.code).toBe('NOT_CANCELLABLE')
  })

  it('cannot cancel someone else’s booking, or a stay that has ended', async () => {
    const b = await setup()
    const asha = await guest(b)
    const ravi = await guest(b, 'ravi@example.com')
    const booking = (await book(b, asha.auth, stay(1, '2026-12-10', '2026-12-13'))).json<BookingDto>()
    expect((await cancel(b, ravi.auth, booking.id)).statusCode).toBe(404)
    advanceHours(24 * 10)
    expect((await cancel(b, asha.auth, booking.id)).json().error.message).toContain('ended')
  })
})

describe('payment holds and the worker', () => {
  const service = (b: Built) =>
    new BookingsService(
      { repo: b.bookingsRepo, jobs: b.jobs, cache: b.cache, attempts: new MemoryAttemptCounter(), log: b.app.log },
      { requiresPayment: true, holdMinutes: 15, now: () => clock },
    )

  it('holds the dates for 15 minutes when payment is required, then releases them', async () => {
    const b = await setup({ BOOKING_REQUIRES_PAYMENT: true })
    const { auth } = await guest(b)
    const booking = (await book(b, auth, stay(1, '2026-12-10', '2026-12-13'))).json<BookingDto>()
    expect(booking.status).toBe('pending_payment')
    expect(booking.holdExpiresAt).toBe(new Date(NOW.getTime() + 15 * 60_000).toISOString())
    expect(b.jobs.holds).toEqual([{ bookingId: booking.id, at: new Date(booking.holdExpiresAt!) }])
    expect(b.jobs.sent).toHaveLength(0) // no "Booked" email until it is paid

    const run = processBookingJob(service(b))
    expect(await run({ kind: 'expire-hold', bookingId: booking.id })).toEqual({ expired: false }) // too early
    advanceHours(0.5)
    expect(await run({ kind: 'expire-hold', bookingId: booking.id })).toEqual({ expired: true })
    expect(await run({ kind: 'expire-hold', bookingId: booking.id })).toEqual({ expired: false }) // repeat-safe

    expect((await b.app.inject({ url: `/v1/bookings/${booking.id}`, headers: auth })).json().status).toBe('expired')
    expect((await book(b, auth, stay(1, '2026-12-10', '2026-12-13'))).statusCode).toBe(201)
  })

  it('sweeps up holds a delayed job missed, and completes finished stays', async () => {
    const b = await setup()
    const { auth } = await guest(b)
    const done = (await book(b, auth, stay(1, '2026-12-05', '2026-12-07'))).json<BookingDto>()
    const later = (await book(b, auth, stay(2, '2027-01-05', '2027-01-07'))).json<BookingDto>()
    const run = processBookingJob(service(b))

    advanceHours(24 * 3) // 7 Dec, the check-out day itself: not complete yet
    expect(await run({ kind: 'sweep' })).toEqual({ expired: [], completed: 0 })
    advanceHours(24)
    expect(await run({ kind: 'sweep' })).toEqual({ expired: [], completed: 1 })
    expect(b.bookingsRepo.rows.find((r) => r.id === done.id)?.status).toBe('completed')
    expect(b.bookingsRepo.rows.find((r) => r.id === later.id)?.status).toBe('confirmed')
  })

  it('sends a queued email through the mailer', async () => {
    const mailer = new MemoryMailer()
    await processEmail(mailer)({ to: 'a@example.com', subject: 'Hi', text: 'Hello' })
    expect(mailer.sent).toEqual([{ to: 'a@example.com', subject: 'Hi', text: 'Hello' }])
  })
})
