import { fileURLToPath } from 'node:url'
import { sql } from 'drizzle-orm'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SORT_KEYS } from '@staynest/shared'
import { createDatabase } from '../src/db/client'
import { listingCalendar } from '../src/db/schema'
import { loadSourceListings, seed } from '../src/db/seedData'
import { PostgresListingsRepository } from '../src/modules/listings/repository'
import { sourceRepository } from './helpers'

/**
 * Runs only when TEST_DATABASE_URL points at an EMPTY, throwaway database (it is wiped first):
 *   TEST_DATABASE_URL=postgres://staynest:staynest@127.0.0.1:5432/staynest_test npm run api:test
 * Checks the real migrations, the seed, the no-overlap constraint, and that Postgres search matches the in-memory one.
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
})
