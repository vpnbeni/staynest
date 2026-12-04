import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { DEFAULT_CANCELLATION_POLICIES, parseListings, type Listing } from '@staynest/shared'
import type { Database } from './client'
import { cancellationPolicies, cancellationPolicyTiers, listingCalendar, listings, users } from './schema'

/**
 * Loads the cancellation policies and src/data/listings.json into the database, cleaned by the same parseListings()
 * the web app uses. Safe to run again: everything is upserted, and imported calendar ranges are replaced.
 * The CLI is seed.ts; tests call seed() directly.
 */

export const LISTINGS_JSON = fileURLToPath(new URL('../../../../src/data/listings.json', import.meta.url))
/** The database or a transaction on it. */
type Executor = Pick<Database, 'insert' | 'delete' | 'execute'>

const POLICY_ROTATION = ['flexible', 'moderate', 'strict'] as const

/** Seeded hosts get an address that can never receive mail (.invalid) and no password, so nobody can sign in as them. */
const hostEmail = (name: string) => `host-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}@hosts.staynest.invalid`

async function seedPolicies(tx: Executor): Promise<Map<string, number>> {
  const ids = new Map<string, number>()
  for (const policy of DEFAULT_CANCELLATION_POLICIES) {
    const [row] = await tx
      .insert(cancellationPolicies)
      .values({ code: policy.code, name: policy.name, description: policy.description })
      .onConflictDoUpdate({ target: cancellationPolicies.code, set: { name: policy.name, description: policy.description } })
      .returning({ id: cancellationPolicies.id })
    ids.set(policy.code, row.id)
    await tx.delete(cancellationPolicyTiers).where(eq(cancellationPolicyTiers.policyId, row.id))
    await tx.insert(cancellationPolicyTiers).values(policy.tiers.map((tier) => ({ policyId: row.id, ...tier })))
  }
  return ids
}

async function seedHosts(tx: Executor, data: Listing[]): Promise<Map<string, string>> {
  const hosts = new Map<string, boolean>()
  for (const l of data) hosts.set(l.host.name, (hosts.get(l.host.name) ?? false) || l.host.superhost)

  const ids = new Map<string, string>()
  for (const [name, superhost] of hosts) {
    const [row] = await tx
      .insert(users)
      .values({ email: hostEmail(name), name, role: 'host', isSuperhost: superhost, passwordHash: null })
      .onConflictDoUpdate({ target: users.email, set: { name, isSuperhost: superhost, role: 'host' } })
      .returning({ id: users.id })
    ids.set(name, row.id)
  }
  return ids
}

async function seedListings(tx: Executor, data: Listing[], policyIds: Map<string, number>, hostIds: Map<string, string>) {
  for (const l of data) {
    const values = {
      id: l.id,
      hostId: hostIds.get(l.host.name)!,
      title: l.title,
      city: l.city,
      type: l.type,
      pricePerNightPaise: l.pricePerNight === null ? null : Math.round(l.pricePerNight * 100),
      maxGuests: l.maxGuests,
      ratingX100: l.rating === null ? null : Math.round(l.rating * 100),
      reviewCount: l.reviewCount,
      amenities: l.amenities,
      images: l.images,
      cancellationPolicyId: policyIds.get(POLICY_ROTATION[l.id % POLICY_ROTATION.length])!,
      status: 'active' as const,
    }
    const { id: _id, ...updatable } = values
    await tx.insert(listings).values(values).onConflictDoUpdate({ target: listings.id, set: updatable })
  }
  // Explicit ids skip the identity sequence; move it past them so the next new listing gets a free id.
  await tx.execute(sql`SELECT setval(pg_get_serial_sequence('listings', 'id'), (SELECT coalesce(max(id), 1) FROM listings))`)

  const ids = data.map((l) => l.id)
  await tx.delete(listingCalendar).where(and(inArray(listingCalendar.listingId, ids), eq(listingCalendar.reason, 'imported')))
  // parseListings already merged overlapping ranges, so these satisfy the no-overlap constraint.
  const ranges = data.flatMap((l) =>
    l.bookedRanges.map((r) => ({ listingId: l.id, checkIn: r.from, checkOut: r.to, reason: 'imported' as const, note: 'from listings.json' })),
  )
  if (ranges.length) await tx.insert(listingCalendar).values(ranges)
  return ranges.length
}

/** Reads and cleans listings.json. Returns the warnings parseListings() found. */
export async function loadSourceListings(): Promise<{ data: Listing[]; warnings: string[] }> {
  const { listings: data, warnings } = parseListings(JSON.parse(await readFile(LISTINGS_JSON, 'utf8')))
  return { data, warnings }
}

export async function seed(db: Database, data: Listing[]): Promise<{ listings: number; ranges: number }> {
  return db.transaction(async (tx) => {
    const policyIds = await seedPolicies(tx)
    const hostIds = await seedHosts(tx, data)
    const ranges = await seedListings(tx, data, policyIds, hostIds)
    return { listings: data.length, ranges }
  })
}
