import { createHash } from 'node:crypto'
import {
  addDays,
  nightsBetween,
  normalizeRanges,
  todayIn,
  type ISODate,
  type ListingDto,
  type ListingPage,
  type ListingSearchQuery,
  type QuoteDto,
} from '@staynest/shared'
import { getOrSet, type Cache } from '../../lib/cache'
import { decodeCursor, encodeCursor } from '../../lib/cursor'
import { badRequest, notFound } from '../../lib/errors'
import { paiseToRupees } from '../../lib/money'
import { MAX_DAYS_AHEAD, MAX_NIGHTS, priceStay } from './pricing'
import { sortValue, type ListingRecord, type ListingsRepository } from './repository'

const MAX_AVAILABILITY_WINDOW_DAYS = 366
const DEFAULT_PAGE_SIZE = 20

/** Bumping this one key invalidates every cached search (after a listing or calendar change). */
export const SEARCH_VERSION_KEY = 'listings:search:version'
export const listingCacheKey = (id: number) => `listings:id:${id}`

export interface ListingsServiceOptions {
  listingTtlSeconds: number
  searchTtlSeconds: number
  now?: () => Date
}

export class ListingsService {
  private readonly repo: ListingsRepository
  private readonly cache: Cache
  private readonly opts: ListingsServiceOptions
  private readonly now: () => Date

  constructor(repo: ListingsRepository, cache: Cache, opts: ListingsServiceOptions) {
    this.repo = repo
    this.cache = cache
    this.opts = opts
    this.now = opts.now ?? (() => new Date())
  }

  async search(query: ListingSearchQuery): Promise<ListingPage> {
    const sort = query.sort ?? 'recommended'
    const limit = query.limit ?? DEFAULT_PAGE_SIZE
    const params = {
      q: query.q?.toLowerCase() || undefined,
      type: query.type || undefined,
      guests: query.guests,
      checkIn: query.checkIn,
      checkOut: query.checkOut,
      sort,
      limit: limit + 1,
      after: query.cursor ? decodeCursor(query.cursor, sort) : undefined,
    }

    // Search results may be up to searchTtl seconds stale. That is fine: a quote or booking always re-checks dates.
    const version = await this.cache.version(SEARCH_VERSION_KEY)
    const key = `listings:search:v${version}:${createHash('sha1').update(JSON.stringify(params)).digest('base64url')}`

    return getOrSet(this.cache, key, this.opts.searchTtlSeconds, async () => {
      const rows = await this.repo.search(params)
      const page = rows.slice(0, limit)
      const last = page[page.length - 1]
      return {
        items: page.map(toSummary),
        nextCursor: rows.length > limit && last ? encodeCursor({ sort, value: sortValue(last, sort), id: last.id }) : null,
      }
    })
  }

  facets() {
    return getOrSet(this.cache, 'listings:facets', this.opts.listingTtlSeconds, () => this.repo.facets())
  }

  /** The listing, with the nights taken over the next year. Availability is read fresh; the rest is cached. */
  async get(id: number): Promise<ListingDto> {
    const record = await this.record(id)
    const today = todayIn(record.timeZone, this.now())
    const taken = await this.repo.unavailable(id, today, addDays(today, MAX_DAYS_AHEAD + MAX_NIGHTS))
    return { ...toSummary(record), bookedRanges: normalizeRanges(taken) }
  }

  async availability(id: number, from: ISODate, to: ISODate) {
    if (nightsBetween(from, to) > MAX_AVAILABILITY_WINDOW_DAYS) {
      throw badRequest('RANGE_TOO_LONG', `Ask for at most ${MAX_AVAILABILITY_WINDOW_DAYS} days at a time.`)
    }
    await this.record(id)
    return { listingId: id, from, to, unavailable: normalizeRanges(await this.repo.unavailable(id, from, to)) }
  }

  /** Prices a stay with the same rules the browser uses (checkStay), but with today's date in the listing's time zone. */
  async quote(id: number, stay: { checkIn: ISODate; checkOut: ISODate; guests: number }): Promise<QuoteDto> {
    const record = await this.record(id)
    const today = todayIn(record.timeZone, this.now())
    const blocked = await this.repo.unavailable(id, stay.checkIn, stay.checkOut)
    const priced = priceStay(record, stay, blocked, today)
    return {
      listingId: id,
      ...stay,
      nights: priced.nights,
      pricePerNight: paiseToRupees(priced.pricePerNightPaise),
      total: paiseToRupees(priced.totalPaise),
      currency: record.currency,
      cancellationPolicy: record.policy,
    }
  }

  private async record(id: number): Promise<ListingRecord> {
    const record = await getOrSet(this.cache, listingCacheKey(id), this.opts.listingTtlSeconds, () => this.repo.findById(id))
    if (!record) throw notFound('Listing')
    return record
  }
}

export function toSummary(r: ListingRecord): Omit<ListingDto, 'bookedRanges'> {
  return {
    id: r.id,
    title: r.title,
    city: r.city,
    type: r.type,
    pricePerNight: r.pricePerNightPaise === null ? null : paiseToRupees(r.pricePerNightPaise),
    currency: r.currency,
    maxGuests: r.maxGuests,
    rating: r.ratingX100 === null ? null : r.ratingX100 / 100,
    reviewCount: r.reviewCount,
    amenities: r.amenities,
    images: r.images,
    host: { name: r.hostName, superhost: r.hostSuperhost },
    cancellationPolicy: r.policy,
  }
}
