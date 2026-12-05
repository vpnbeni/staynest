import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SORT_KEYS } from '@staynest/shared'
import { createDatabase } from '../src/db/client'
import { listingCalendar } from '../src/db/schema'
import { loadSourceListings, seed } from '../src/db/seedData'
import { PostgresAuthRepository } from '../src/modules/auth/repository'
import { PostgresBookingsRepository, type NewBooking } from '../src/modules/bookings/repository'
import { PostgresWishlistRepository } from '../src/modules/wishlist/repository'
import { PostgresListingsRepository } from '../src/modules/listings/repository'
import { sourceRepository } from './helpers'

/**
 * Runs only when TEST_DATABASE_URL points at an EMPTY, throwaway database (it is wiped first):
 *   TEST_DATABASE_URL=postgres://staynest:staynest@127.0.0.1:5432/staynest_test npm run api:test
 * Checks the real migrations, the seed, the no-overlap constraint, that Postgres search matches the in-memory one,
 * and that the auth updates that must win exactly once (codes, refresh rotation) do so under concurrency.
 */
const url = process.env.TEST_DATABASE_URL

describe.skipIf(!url)('Postgres', () => {
  const database = url ? createDatabase(url, 4) : undefined!
  const db = database?.db
  const repo = db ? new PostgresListingsRepository(db) : undefined!

  beforeAll(async () => {
    if (!/test/i.test(new URL(url!).pathname)) throw new Error('TEST_DATABASE_URL must name a database with "test" in it; it gets wiped.')
    await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;`)
    await migrate(db, { migrationsFolder: fileURLToPath(new URL('../src/db/migrations', import.meta.url)) })
    const { data } = await loadSourceListings()
    await seed(db, data)
    await seed(db, data) // seeding twice must be harmless
  })

  afterAll(async () => {
    await database?.close()
  })

  it('refuses two stays that share a night, even if inserted at the same moment', async () => {
    const insert = (checkIn: string, checkOut: string) =>
      db.insert(listingCalendar).values({ listingId: 2, checkIn, checkOut, reason: 'host_block' })
    const results = await Promise.allSettled([insert('2027-05-01', '2027-05-05'), insert('2027-05-03', '2027-05-06')])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason.cause?.code ?? rejected.reason.code).toBe('23P01') // exclusion_violation
  })

  it('allows a stay that starts on another one’s check-out day', async () => {
    await db.insert(listingCalendar).values({ listingId: 2, checkIn: '2027-06-01', checkOut: '2027-06-04', reason: 'host_block' })
    await expect(
      db.insert(listingCalendar).values({ listingId: 2, checkIn: '2027-06-04', checkOut: '2027-06-06', reason: 'host_block' }),
    ).resolves.toBeDefined()
  })

  it.each(SORT_KEYS)('returns the same pages as the in-memory repository (sort=%s)', async (sort) => {
    const { repo: memory } = await sourceRepository()
    for (const filters of [{}, { q: 'goa' }, { guests: 4 }, { checkIn: '2026-12-22', checkOut: '2026-12-23' }]) {
      const pg = await repo.search({ sort, limit: 100, ...filters })
      const mem = await memory.search({ sort, limit: 100, ...filters })
      expect(pg.map((r) => r.id), JSON.stringify(filters)).toEqual(mem.map((r) => r.id))
    }
  })

  it('finds a listing with its host and policy', async () => {
    const row = await repo.findById(1)
    expect(row).toMatchObject({ id: 1, pricePerNightPaise: 680000, currency: 'INR', policy: { code: 'moderate' } })
    expect(row?.checkInTime).toBe('14:00:00')
  })

  describe('auth repository', () => {
    const auth = () => new PostgresAuthRepository(db)

    it('treats emails case-insensitively and refuses a duplicate sign-up', async () => {
      const first = await auth().createUser({ email: 'case@example.com', name: 'A', passwordHash: 'x' })
      expect(first).toBeDefined()
      expect(await auth().createUser({ email: 'CASE@example.com', name: 'B', passwordHash: 'y' })).toBeUndefined()
      expect((await auth().findUserByEmail('Case@Example.com'))?.id).toBe(first!.id)
    })

    it('lets only one of two concurrent requests use a code', async () => {
      const user = (await auth().createUser({ email: 'otp@example.com', name: 'A', passwordHash: 'x' }))!
      const now = new Date()
      await auth().createOtp({ userId: user.id, purpose: 'verify_email', codeHash: 'h1', expiresAt: new Date(now.getTime() + 60_000), createdAt: now })
      const otp = (await auth().findActiveOtp(user.id, 'verify_email', now))!
      const results = await Promise.all([auth().consumeOtp(otp.id, now), auth().consumeOtp(otp.id, now)])
      expect(results.filter(Boolean)).toHaveLength(1)
    })

    it('kills the previous code when a new one is created', async () => {
      const user = (await auth().createUser({ email: 'otp2@example.com', name: 'A', passwordHash: 'x' }))!
      const t1 = new Date()
      const t2 = new Date(t1.getTime() + 1000)
      await auth().createOtp({ userId: user.id, purpose: 'verify_email', codeHash: 'old', expiresAt: new Date(t1.getTime() + 600_000), createdAt: t1 })
      await auth().createOtp({ userId: user.id, purpose: 'verify_email', codeHash: 'new', expiresAt: new Date(t2.getTime() + 600_000), createdAt: t2 })
      expect((await auth().findActiveOtp(user.id, 'verify_email', t2))?.codeHash).toBe('new')
      expect(await auth().recentOtps(user.id, 'verify_email', t1)).toHaveLength(2)
    })

    it('lets only one of two concurrent refreshes rotate a token', async () => {
      const user = (await auth().createUser({ email: 'rt@example.com', name: 'A', passwordHash: 'x' }))!
      const now = new Date()
      const token = (hash: string) => ({
        id: randomUUID(), userId: user.id, familyId: user.id, tokenHash: hash,
        expiresAt: new Date(now.getTime() + 86_400_000), userAgent: null, ip: '127.0.0.1', createdAt: now,
      })
      const original = token('rt-0')
      await auth().insertRefreshToken(original)
      const results = await Promise.all([
        auth().rotateRefreshToken(original.id, token('rt-a'), now),
        auth().rotateRefreshToken(original.id, token('rt-b'), now),
      ])
      expect(results.filter(Boolean)).toHaveLength(1)
      await auth().revokeRefreshFamily(user.id, now)
      expect((await auth().findRefreshTokenByHash(results[0] ? 'rt-a' : 'rt-b'))?.revokedAt).not.toBeNull()
    })
  })

  describe('bookings repository', () => {
    const bookingsRepo = () => new PostgresBookingsRepository(db)
    const newBooking = async (guestId: string, over: Partial<NewBooking> = {}): Promise<NewBooking> => {
      const listing = (await bookingsRepo().bookableListing(3))!
      return {
        id: randomUUID(), listingId: 3, guestId, checkIn: '2027-08-10', checkOut: '2027-08-12', guests: 1, nights: 2,
        pricePerNightPaise: listing.pricePerNightPaise!, totalPaise: 2 * listing.pricePerNightPaise!, currency: 'INR',
        status: 'confirmed', holdExpiresAt: null, confirmedAt: new Date(), policy: listing.policy,
        idempotencyKey: randomUUID(), createdAt: new Date(), ...over,
      }
    }
    const guestId = async (email: string) => (await new PostgresAuthRepository(db).createUser({ email, name: 'G', passwordHash: 'x' }))!.id

    it('reads a listing with its policy tiers, best tier first', async () => {
      const listing = await bookingsRepo().bookableListing(2) // id % 3 = 2 → strict
      expect(listing?.policy).toEqual({ code: 'strict', name: 'Strict', description: expect.any(String), tiers: [
        { minHoursBeforeCheckIn: 336, refundPercent: 100 }, { minHoursBeforeCheckIn: 168, refundPercent: 50 },
      ] })
    })

    it('lets exactly one of two simultaneous bookings for the same nights through', async () => {
      const [a, b] = [await guestId('race-a@example.com'), await guestId('race-b@example.com')]
      const results = await Promise.all([
        bookingsRepo().create(await newBooking(a)),
        bookingsRepo().create(await newBooking(b, { checkIn: '2027-08-11', checkOut: '2027-08-13' })),
      ])
      expect(results.filter((r) => r.ok)).toHaveLength(1)
      expect(results.find((r) => !r.ok)).toEqual({ ok: false, reason: 'dates_taken' })
    })

    it('reports a reused idempotency key, stores the policy snapshot, and frees nights on cancel', async () => {
      const guest = await guestId('idem@example.com')
      const first = await newBooking(guest, { checkIn: '2027-09-01', checkOut: '2027-09-03' })
      const created = await bookingsRepo().create(first)
      expect(created.ok && created.booking.policy.tiers).toHaveLength(2)
      expect(await bookingsRepo().create({ ...(await newBooking(guest, { checkIn: '2027-09-10', checkOut: '2027-09-11' })), idempotencyKey: first.idempotencyKey }))
        .toEqual({ ok: false, reason: 'duplicate_key' })

      const cancelled = await bookingsRepo().cancel(first.id, guest, { cancelledAt: new Date(), cancelledBy: 'guest', reason: null, refundPercent: 50, refundPaise: 100 })
      expect(cancelled?.status).toBe('cancelled')
      expect(await bookingsRepo().taken(3, '2027-09-01', '2027-09-03')).toEqual([])
      expect(await bookingsRepo().cancel(first.id, guest, { cancelledAt: new Date(), cancelledBy: 'guest', reason: null, refundPercent: 0, refundPaise: 0 })).toBeUndefined()
    })

    it('expires overdue holds and completes finished stays in the sweep', async () => {
      const guest = await guestId('sweep@example.com')
      const hold = await newBooking(guest, { checkIn: '2027-10-01', checkOut: '2027-10-02', status: 'pending_payment', confirmedAt: null, holdExpiresAt: new Date(Date.now() - 1000) })
      const past = await newBooking(guest, { checkIn: '2027-10-05', checkOut: '2027-10-06' })
      await bookingsRepo().create(hold)
      await bookingsRepo().create(past)
      const result = await bookingsRepo().sweep(new Date('2027-10-08T00:00:00Z'))
      expect(result.expired).toContain(hold.id)
      expect(result.completed).toBeGreaterThanOrEqual(1)
      expect((await bookingsRepo().findById(past.id))?.status).toBe('completed')
      expect(await bookingsRepo().taken(3, '2027-10-01', '2027-10-02')).toEqual([])
    })
  })

  describe('wishlist repository', () => {
    it('adds without duplicates and keeps only real listings', async () => {
      const user = (await new PostgresAuthRepository(db).createUser({ email: 'wish@example.com', name: 'W', passwordHash: 'x' }))!
      const repo = new PostgresWishlistRepository(db)
      expect(await repo.existingListings([1, 2, 99999])).toEqual(expect.arrayContaining([1, 2]))
      await repo.add(user.id, [1, 2], new Date())
      await repo.add(user.id, [2], new Date())
      expect(await repo.count(user.id)).toBe(2)
      await repo.remove(user.id, 1)
      expect((await repo.list(user.id)).map((e) => e.listingId)).toEqual([2])
    })
  })
})
