import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm'
import { rangesOverlap, todayIn, type BookingStatus, type CancellationTier, type DateRange, type ISODate } from '@staynest/shared'
import type { Database } from '../../db/client'
import { bookings, cancellationPolicies, cancellationPolicyTiers, listingCalendar, listings, users } from '../../db/schema'
import type { MemoryListingsRepository } from '../listings/repository'

export interface PolicySnapshot {
  code: string
  name: string
  description: string
  tiers: CancellationTier[]
}

/** A listing as the booking flow needs it, read fresh (never from cache): the price must be current. */
export interface BookableListing {
  id: number
  hostId: string
  title: string
  pricePerNightPaise: number | null
  currency: string
  maxGuests: number
  timeZone: string
  checkInTime: string
  policy: PolicySnapshot
}

export interface BookingRecord {
  id: string
  listingId: number
  guestId: string
  listingTitle: string
  city: string
  image: string | null
  timeZone: string
  checkInTime: string
  checkIn: ISODate
  checkOut: ISODate
  guests: number
  nights: number
  pricePerNightPaise: number
  totalPaise: number
  currency: string
  status: BookingStatus
  holdExpiresAt: Date | null
  policy: PolicySnapshot
  idempotencyKey: string
  cancelledAt: Date | null
  cancelledBy: 'guest' | 'host' | 'system' | null
  cancellationReason: string | null
  refundPercent: number | null
  refundPaise: number | null
  createdAt: Date
}

export interface NewBooking {
  id: string
  listingId: number
  guestId: string
  checkIn: ISODate
  checkOut: ISODate
  guests: number
  nights: number
  pricePerNightPaise: number
  totalPaise: number
  currency: string
  status: 'pending_payment' | 'confirmed'
  holdExpiresAt: Date | null
  confirmedAt: Date | null
  policy: PolicySnapshot
  idempotencyKey: string
  createdAt: Date
}

export interface Cancellation {
  cancelledAt: Date
  cancelledBy: 'guest' | 'host' | 'system'
  reason: string | null
  refundPercent: number
  refundPaise: number
}

export type CreateResult = { ok: true; booking: BookingRecord } | { ok: false; reason: 'dates_taken' | 'duplicate_key' }

/** Newest first: the cursor is the last row's (createdAt, id). */
export interface BookingCursor {
  createdAt: Date
  id: string
}

export interface BookingsRepository {
  bookableListing(id: number): Promise<BookableListing | undefined>
  /** Taken ranges overlapping [from, to). */
  taken(listingId: number, from: ISODate, to: ISODate): Promise<DateRange[]>
  findByIdempotencyKey(guestId: string, key: string): Promise<BookingRecord | undefined>
  /** Inserts the booking and its calendar nights together. The no-overlap constraint decides races. */
  create(booking: NewBooking): Promise<CreateResult>
  findForGuest(id: string, guestId: string): Promise<BookingRecord | undefined>
  findById(id: string): Promise<BookingRecord | undefined>
  listForGuest(guestId: string, limit: number, after?: BookingCursor): Promise<BookingRecord[]>
  /** Cancels if still pending or confirmed, and frees the nights. Undefined if it was not cancellable (or not found). */
  cancel(id: string, guestId: string, cancellation: Cancellation): Promise<BookingRecord | undefined>
  /** Expires one unpaid booking whose hold has run out, and frees the nights. Undefined if nothing to do. */
  expireHold(id: string, now: Date): Promise<BookingRecord | undefined>
  /** Expires every overdue hold and completes every finished stay. */
  sweep(now: Date): Promise<{ expired: string[]; completed: number }>
  guestContact(guestId: string): Promise<{ email: string; name: string } | undefined>
}

const ACTIVE: BookingStatus[] = ['pending_payment', 'confirmed']

// ── Postgres ────────────────────────────────────────────────────────────────

/** Postgres error code and constraint, whether the error comes straight from postgres.js or wrapped by Drizzle. */
function pgError(error: unknown): { code?: string; constraint?: string } {
  const e = error as { code?: string; constraint_name?: string; cause?: { code?: string; constraint_name?: string } }
  return { code: e.code ?? e.cause?.code, constraint: e.constraint_name ?? e.cause?.constraint_name }
}

export class PostgresBookingsRepository implements BookingsRepository {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  private select() {
    return this.db
      .select({
        id: bookings.id,
        listingId: bookings.listingId,
        guestId: bookings.guestId,
        listingTitle: listings.title,
        city: listings.city,
        image: sql<string | null>`${listings.images}[1]`,
        timeZone: listings.timeZone,
        checkInTime: listings.checkInTime,
        checkIn: bookings.checkIn,
        checkOut: bookings.checkOut,
        guests: bookings.guests,
        nights: bookings.nights,
        pricePerNightPaise: bookings.pricePerNightPaise,
        totalPaise: bookings.totalPaise,
        currency: bookings.currency,
        status: bookings.status,
        holdExpiresAt: bookings.holdExpiresAt,
        policy: sql<PolicySnapshot>`${bookings.cancellationPolicySnapshot}`,
        idempotencyKey: bookings.idempotencyKey,
        cancelledAt: bookings.cancelledAt,
        cancelledBy: bookings.cancelledBy,
        cancellationReason: bookings.cancellationReason,
        refundPercent: bookings.refundPercent,
        refundPaise: bookings.refundPaise,
        createdAt: bookings.createdAt,
      })
      .from(bookings)
      .innerJoin(listings, eq(listings.id, bookings.listingId))
  }

  async bookableListing(id: number): Promise<BookableListing | undefined> {
    const [row] = await this.db
      .select({
        id: listings.id,
        hostId: listings.hostId,
        title: listings.title,
        pricePerNightPaise: listings.pricePerNightPaise,
        currency: listings.currency,
        maxGuests: listings.maxGuests,
        timeZone: listings.timeZone,
        checkInTime: listings.checkInTime,
        policyId: cancellationPolicies.id,
        code: cancellationPolicies.code,
        name: cancellationPolicies.name,
        description: cancellationPolicies.description,
      })
      .from(listings)
      .innerJoin(cancellationPolicies, eq(cancellationPolicies.id, listings.cancellationPolicyId))
      .where(and(eq(listings.id, id), eq(listings.status, 'active')))
      .limit(1)
    if (!row) return undefined
    const tiers = await this.db
      .select({ minHoursBeforeCheckIn: cancellationPolicyTiers.minHoursBeforeCheckIn, refundPercent: cancellationPolicyTiers.refundPercent })
      .from(cancellationPolicyTiers)
      .where(eq(cancellationPolicyTiers.policyId, row.policyId))
      .orderBy(desc(cancellationPolicyTiers.minHoursBeforeCheckIn))
    const { policyId: _policyId, code, name, description, ...listing } = row
    return { ...listing, policy: { code, name, description, tiers } }
  }

  async taken(listingId: number, from: ISODate, to: ISODate): Promise<DateRange[]> {
    return this.db
      .select({ from: listingCalendar.checkIn, to: listingCalendar.checkOut })
      .from(listingCalendar)
      .where(
        and(
          eq(listingCalendar.listingId, listingId),
          sql`daterange(${listingCalendar.checkIn}, ${listingCalendar.checkOut}, '[)') && daterange(${from}::date, ${to}::date, '[)')`,
        ),
      )
  }

  async findByIdempotencyKey(guestId: string, key: string) {
    const [row] = await this.select()
      .where(and(eq(bookings.guestId, guestId), eq(bookings.idempotencyKey, key)))
      .limit(1)
    return row
  }

  async create(b: NewBooking): Promise<CreateResult> {
    try {
      await this.db.transaction(async (tx) => {
        const { policy, ...rest } = b
        await tx.insert(bookings).values({ ...rest, cancellationPolicySnapshot: policy })
        await tx.insert(listingCalendar).values({ listingId: b.listingId, checkIn: b.checkIn, checkOut: b.checkOut, reason: 'booking', bookingId: b.id })
      })
    } catch (error) {
      const { code, constraint } = pgError(error)
      if (code === '23P01') return { ok: false, reason: 'dates_taken' } // exclusion_violation: another stay got there first
      if (code === '23505' && constraint === 'bookings_guest_idempotency_uq') return { ok: false, reason: 'duplicate_key' }
      throw error
    }
    return { ok: true, booking: (await this.findById(b.id))! }
  }

  async findById(id: string) {
    const [row] = await this.select().where(eq(bookings.id, id)).limit(1)
    return row
  }

  async findForGuest(id: string, guestId: string) {
    const [row] = await this.select()
      .where(and(eq(bookings.id, id), eq(bookings.guestId, guestId)))
      .limit(1)
    return row
  }

  async listForGuest(guestId: string, limit: number, after?: BookingCursor) {
    const page = after
      ? or(lt(bookings.createdAt, after.createdAt), and(eq(bookings.createdAt, after.createdAt), lt(bookings.id, after.id)))
      : undefined
    return this.select()
      .where(and(eq(bookings.guestId, guestId), page))
      .orderBy(desc(bookings.createdAt), desc(bookings.id))
      .limit(limit)
  }

  async cancel(id: string, guestId: string, c: Cancellation) {
    const done = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(bookings)
        .set({
          status: 'cancelled',
          cancelledAt: c.cancelledAt,
          cancelledBy: c.cancelledBy,
          cancellationReason: c.reason,
          refundPercent: c.refundPercent,
          refundPaise: c.refundPaise,
          holdExpiresAt: null,
        })
        .where(and(eq(bookings.id, id), eq(bookings.guestId, guestId), inArray(bookings.status, ACTIVE)))
        .returning({ id: bookings.id })
      if (rows.length !== 1) return false
      await tx.delete(listingCalendar).where(eq(listingCalendar.bookingId, id))
      return true
    })
    return done ? this.findById(id) : undefined
  }

  async expireHold(id: string, now: Date) {
    const done = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(bookings)
        .set({ status: 'expired' })
        .where(and(eq(bookings.id, id), eq(bookings.status, 'pending_payment'), sql`${bookings.holdExpiresAt} <= ${now}`))
        .returning({ id: bookings.id })
      if (rows.length !== 1) return false
      await tx.delete(listingCalendar).where(eq(listingCalendar.bookingId, id))
      return true
    })
    return done ? this.findById(id) : undefined
  }

  async sweep(now: Date) {
    return this.db.transaction(async (tx) => {
      const expired = await tx
        .update(bookings)
        .set({ status: 'expired' })
        .where(and(eq(bookings.status, 'pending_payment'), sql`${bookings.holdExpiresAt} <= ${now}`))
        .returning({ id: bookings.id })
      const ids = expired.map((r) => r.id)
      if (ids.length) await tx.delete(listingCalendar).where(inArray(listingCalendar.bookingId, ids))
      // A stay is complete from the day after check-out, in the listing's own time zone.
      const completed = await tx
        .update(bookings)
        .set({ status: 'completed' })
        .where(
          and(
            eq(bookings.status, 'confirmed'),
            sql`${bookings.checkOut} < (SELECT (${now}::timestamptz AT TIME ZONE ${listings.timeZone})::date FROM ${listings} WHERE ${listings.id} = ${bookings.listingId})`,
          ),
        )
        .returning({ id: bookings.id })
      return { expired: ids, completed: completed.length }
    })
  }

  async guestContact(guestId: string) {
    const [row] = await this.db.select({ email: users.email, name: users.name }).from(users).where(eq(users.id, guestId)).limit(1)
    return row
  }
}

// ── In memory (tests) ──────────────────────────────────────────────────────

/**
 * Bookings over the in-memory listings: a booking adds its range to the listings' calendar, cancelling removes it,
 * so search and availability see bookings exactly as they would with Postgres.
 */
export class MemoryBookingsRepository implements BookingsRepository {
  readonly rows: BookingRecord[] = []
  private readonly listings: MemoryListingsRepository
  private readonly policies: Map<string, CancellationTier[]>
  private readonly hostOf: (listingId: number) => string
  private readonly contactOf: (guestId: string) => Promise<{ email: string; name: string } | undefined>
  private readonly ranges = new Map<string, DateRange>()

  constructor(opts: {
    listings: MemoryListingsRepository
    /** Tiers per policy code. */
    policies: Map<string, CancellationTier[]>
    hostOf?: (listingId: number) => string
    contactOf?: (guestId: string) => Promise<{ email: string; name: string } | undefined>
  }) {
    this.listings = opts.listings
    this.policies = opts.policies
    this.hostOf = opts.hostOf ?? (() => 'host')
    this.contactOf = opts.contactOf ?? (async () => undefined)
  }

  async bookableListing(id: number): Promise<BookableListing | undefined> {
    const r = await this.listings.findById(id)
    if (!r) return undefined
    return {
      id: r.id,
      hostId: this.hostOf(r.id),
      title: r.title,
      pricePerNightPaise: r.pricePerNightPaise,
      currency: r.currency,
      maxGuests: r.maxGuests,
      timeZone: r.timeZone,
      checkInTime: r.checkInTime,
      policy: { ...r.policy, tiers: this.policies.get(r.policy.code) ?? [] },
    }
  }

  taken(listingId: number, from: ISODate, to: ISODate) {
    return this.listings.unavailable(listingId, from, to)
  }

  async findByIdempotencyKey(guestId: string, key: string) {
    return this.rows.find((b) => b.guestId === guestId && b.idempotencyKey === key)
  }

  async create(b: NewBooking): Promise<CreateResult> {
    if (await this.findByIdempotencyKey(b.guestId, b.idempotencyKey)) return { ok: false, reason: 'duplicate_key' }
    const range = { from: b.checkIn, to: b.checkOut }
    const calendar = this.listings.calendar.get(b.listingId) ?? []
    if (calendar.some((r) => rangesOverlap(r, range))) return { ok: false, reason: 'dates_taken' }
    this.listings.calendar.set(b.listingId, [...calendar, range])
    this.ranges.set(b.id, range)

    const listing = (await this.listings.findById(b.listingId))!
    const { confirmedAt: _confirmedAt, ...rest } = b
    const record: BookingRecord = {
      ...rest,
      listingTitle: listing.title,
      city: listing.city,
      image: listing.images[0] ?? null,
      timeZone: listing.timeZone,
      checkInTime: listing.checkInTime,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      refundPercent: null,
      refundPaise: null,
    }
    this.rows.push(record)
    return { ok: true, booking: { ...record } }
  }

  async findById(id: string) {
    const row = this.rows.find((b) => b.id === id)
    return row && { ...row }
  }

  async findForGuest(id: string, guestId: string) {
    const row = this.rows.find((b) => b.id === id && b.guestId === guestId)
    return row && { ...row }
  }

  async listForGuest(guestId: string, limit: number, after?: BookingCursor) {
    return this.rows
      .filter((b) => b.guestId === guestId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))
      .filter((b) => !after || b.createdAt < after.createdAt || (b.createdAt.getTime() === after.createdAt.getTime() && b.id < after.id))
      .slice(0, limit)
      .map((b) => ({ ...b }))
  }

  private release(id: string, listingId: number) {
    const range = this.ranges.get(id)
    if (!range) return
    this.listings.calendar.set(listingId, (this.listings.calendar.get(listingId) ?? []).filter((r) => r !== range))
    this.ranges.delete(id)
  }

  async cancel(id: string, guestId: string, c: Cancellation) {
    const row = this.rows.find((b) => b.id === id && b.guestId === guestId)
    if (!row || !ACTIVE.includes(row.status)) return undefined
    Object.assign(row, {
      status: 'cancelled',
      cancelledAt: c.cancelledAt,
      cancelledBy: c.cancelledBy,
      cancellationReason: c.reason,
      refundPercent: c.refundPercent,
      refundPaise: c.refundPaise,
      holdExpiresAt: null,
    })
    this.release(id, row.listingId)
    return { ...row }
  }

  async expireHold(id: string, now: Date) {
    const row = this.rows.find((b) => b.id === id)
    if (!row || row.status !== 'pending_payment' || !row.holdExpiresAt || row.holdExpiresAt > now) return undefined
    row.status = 'expired'
    this.release(id, row.listingId)
    return { ...row }
  }

  async sweep(now: Date) {
    const expired: string[] = []
    for (const row of this.rows) if (await this.expireHold(row.id, now)) expired.push(row.id)
    let completed = 0
    for (const row of this.rows) {
      if (row.status === 'confirmed' && row.checkOut < todayIn(row.timeZone, now)) {
        row.status = 'completed'
        completed++
      }
    }
    return { expired, completed }
  }

  guestContact(guestId: string) {
    return this.contactOf(guestId)
  }
}
