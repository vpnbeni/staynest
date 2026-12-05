import { and, eq, gte, ilike, inArray, or, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { rangesOverlap, type DateRange, type ISODate, type SortKey } from '@staynest/shared'
import type { Database } from '../../db/client'
import { cancellationPolicies, listingCalendar, listings, users } from '../../db/schema'
import type { Cursor } from '../../lib/cursor'

/** A listing as stored, joined with its host and policy. Money in paise, rating × 100. */
export interface ListingRecord {
  id: number
  title: string
  city: string
  type: string
  pricePerNightPaise: number | null
  currency: string
  maxGuests: number
  ratingX100: number | null
  reviewCount: number
  amenities: string[]
  images: string[]
  hostName: string
  hostSuperhost: boolean
  timeZone: string
  checkInTime: string
  policy: { code: string; name: string; description: string }
}

export interface SearchParams {
  /** Lower-cased search text; matched against title and city. */
  q?: string
  type?: string
  guests?: number
  /** Only listings with no taken night in [checkIn, checkOut). */
  checkIn?: ISODate
  checkOut?: ISODate
  sort: SortKey
  /** Rows to return. The service asks for one more than a page to learn whether another page exists. */
  limit: number
  after?: Cursor
}

/** Data access for listings. Services depend on this interface, not on Postgres, so they can be tested with a fake. */
export interface ListingsRepository {
  search(params: SearchParams): Promise<ListingRecord[]>
  findById(id: number): Promise<ListingRecord | undefined>
  /** Active listings among `ids`, in no particular order. */
  findByIds(ids: number[]): Promise<ListingRecord[]>
  /** Taken ranges that overlap [from, to), sorted by check-in. */
  unavailable(listingId: number, from: ISODate, to: ISODate): Promise<DateRange[]>
  facets(): Promise<{ types: string[]; cities: string[] }>
}

/** The column a sort orders by, as stored, for building and reading cursors. */
export function sortValue(record: ListingRecord, sort: SortKey): number | null {
  if (sort === 'price-asc' || sort === 'price-desc') return record.pricePerNightPaise
  if (sort === 'rating') return record.ratingX100
  return null
}

// ── Postgres ────────────────────────────────────────────────────────────────

const escapeLike = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/** Rows after the cursor, for ORDER BY col <dir> NULLS LAST, id ASC. */
function afterCursor(col: AnyColumn, dir: 'asc' | 'desc', cursor: Cursor): SQL {
  if (cursor.value === null) return sql`(${col} IS NULL AND ${listings.id} > ${cursor.id})`
  const beyond = dir === 'asc' ? sql`${col} > ${cursor.value}` : sql`${col} < ${cursor.value}`
  return sql`(${beyond} OR (${col} = ${cursor.value} AND ${listings.id} > ${cursor.id}) OR ${col} IS NULL)`
}

const SORTS: Record<SortKey, { col: AnyColumn; dir: 'asc' | 'desc' } | null> = {
  recommended: null,
  'price-asc': { col: listings.pricePerNightPaise, dir: 'asc' },
  'price-desc': { col: listings.pricePerNightPaise, dir: 'desc' },
  rating: { col: listings.ratingX100, dir: 'desc' },
}

export class PostgresListingsRepository implements ListingsRepository {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  private select() {
    return this.db
      .select({
        id: listings.id,
        title: listings.title,
        city: listings.city,
        type: listings.type,
        pricePerNightPaise: listings.pricePerNightPaise,
        currency: listings.currency,
        maxGuests: listings.maxGuests,
        ratingX100: listings.ratingX100,
        reviewCount: listings.reviewCount,
        amenities: listings.amenities,
        images: listings.images,
        hostName: users.name,
        hostSuperhost: users.isSuperhost,
        timeZone: listings.timeZone,
        checkInTime: listings.checkInTime,
        policy: {
          code: cancellationPolicies.code,
          name: cancellationPolicies.name,
          description: cancellationPolicies.description,
        },
      })
      .from(listings)
      .innerJoin(users, eq(users.id, listings.hostId))
      .innerJoin(cancellationPolicies, eq(cancellationPolicies.id, listings.cancellationPolicyId))
  }

  async search(p: SearchParams): Promise<ListingRecord[]> {
    const conditions: (SQL | undefined)[] = [eq(listings.status, 'active')]
    if (p.q) {
      const pattern = `%${escapeLike(p.q)}%`
      conditions.push(or(ilike(listings.title, pattern), ilike(listings.city, pattern)))
    }
    if (p.type) conditions.push(eq(listings.type, p.type))
    if (p.guests) conditions.push(gte(listings.maxGuests, p.guests))
    if (p.checkIn && p.checkOut) {
      conditions.push(sql`NOT EXISTS (
        SELECT 1 FROM ${listingCalendar}
        WHERE ${listingCalendar.listingId} = ${listings.id}
          AND daterange(${listingCalendar.checkIn}, ${listingCalendar.checkOut}, '[)')
           && daterange(${p.checkIn}::date, ${p.checkOut}::date, '[)'))`)
    }

    const sort = SORTS[p.sort]
    if (p.after) conditions.push(sort ? afterCursor(sort.col, sort.dir, p.after) : sql`${listings.id} > ${p.after.id}`)
    const order = sort
      ? [sql`${sort.col} ${sql.raw(sort.dir)} NULLS LAST`, sql`${listings.id} ASC`]
      : [sql`${listings.id} ASC`]

    return this.select()
      .where(and(...conditions))
      .orderBy(...order)
      .limit(p.limit)
  }

  async findById(id: number): Promise<ListingRecord | undefined> {
    const [row] = await this.select()
      .where(and(eq(listings.id, id), eq(listings.status, 'active')))
      .limit(1)
    return row
  }

  async findByIds(ids: number[]): Promise<ListingRecord[]> {
    if (!ids.length) return []
    return this.select().where(and(inArray(listings.id, ids), eq(listings.status, 'active')))
  }

  async unavailable(listingId: number, from: ISODate, to: ISODate): Promise<DateRange[]> {
    return this.db
      .select({ from: listingCalendar.checkIn, to: listingCalendar.checkOut })
      .from(listingCalendar)
      .where(
        and(
          eq(listingCalendar.listingId, listingId),
          sql`daterange(${listingCalendar.checkIn}, ${listingCalendar.checkOut}, '[)') && daterange(${from}::date, ${to}::date, '[)')`,
        ),
      )
      .orderBy(listingCalendar.checkIn)
  }

  async facets(): Promise<{ types: string[]; cities: string[] }> {
    const active = eq(listings.status, 'active')
    const [types, cities] = await Promise.all([
      this.db.selectDistinct({ v: listings.type }).from(listings).where(active).orderBy(listings.type),
      this.db.selectDistinct({ v: listings.city }).from(listings).where(active).orderBy(listings.city),
    ])
    return { types: types.map((r) => r.v), cities: cities.map((r) => r.v) }
  }
}

// ── In memory (tests, local experiments) ───────────────────────────────────

/** Same behaviour as the Postgres repository, over arrays. */
export class MemoryListingsRepository implements ListingsRepository {
  readonly records: ListingRecord[]
  readonly calendar: Map<number, DateRange[]>

  constructor(records: ListingRecord[], calendar = new Map<number, DateRange[]>()) {
    this.records = records
    this.calendar = calendar
  }

  async search(p: SearchParams): Promise<ListingRecord[]> {
    const dir = p.sort === 'price-asc' ? 'asc' : 'desc'
    const value = (r: ListingRecord) => sortValue(r, p.sort)
    const compare = (a: ListingRecord, b: ListingRecord) => {
      if (p.sort !== 'recommended') {
        const va = value(a)
        const vb = value(b)
        if (va !== vb) {
          if (va === null) return 1
          if (vb === null) return -1
          return dir === 'asc' ? va - vb : vb - va
        }
      }
      return a.id - b.id
    }
    const wanted = p.checkIn && p.checkOut ? { from: p.checkIn, to: p.checkOut } : null
    return this.records
      .filter((r) => !p.q || r.title.toLowerCase().includes(p.q) || r.city.toLowerCase().includes(p.q))
      .filter((r) => !p.type || r.type === p.type)
      .filter((r) => !p.guests || r.maxGuests >= p.guests)
      .filter((r) => !wanted || !(this.calendar.get(r.id) ?? []).some((range) => rangesOverlap(range, wanted)))
      .sort(compare)
      .filter((r) => {
        if (!p.after) return true
        const cursorRow = { ...r, id: p.after.id, pricePerNightPaise: p.after.value, ratingX100: p.after.value }
        return compare(cursorRow, r) < 0
      })
      .slice(0, p.limit)
  }

  async findById(id: number): Promise<ListingRecord | undefined> {
    return this.records.find((r) => r.id === id)
  }

  async findByIds(ids: number[]): Promise<ListingRecord[]> {
    return this.records.filter((r) => ids.includes(r.id))
  }

  async unavailable(listingId: number, from: ISODate, to: ISODate): Promise<DateRange[]> {
    return (this.calendar.get(listingId) ?? [])
      .filter((range) => rangesOverlap(range, { from, to }))
      .sort((a, b) => a.from.localeCompare(b.from))
  }

  async facets(): Promise<{ types: string[]; cities: string[] }> {
    const unique = (values: string[]) => [...new Set(values)].sort()
    return { types: unique(this.records.map((r) => r.type)), cities: unique(this.records.map((r) => r.city)) }
  }
}
