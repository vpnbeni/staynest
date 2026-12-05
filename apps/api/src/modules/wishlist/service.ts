import type { WishlistDto } from '@staynest/shared'
import { notFound, unprocessable } from '../../lib/errors'
import type { ListingsRepository } from '../listings/repository'
import { toSummary } from '../listings/service'
import type { WishlistRepository } from './repository'

/** Keeps one account from storing an unbounded list. */
export const WISHLIST_MAX = 500

export class WishlistService {
  private readonly repo: WishlistRepository
  private readonly listings: ListingsRepository
  private readonly now: () => Date

  constructor(repo: WishlistRepository, listings: ListingsRepository, now: () => Date = () => new Date()) {
    this.repo = repo
    this.listings = listings
    this.now = now
  }

  /** Newest first, with each listing's card data. Listings that were taken down are left out. */
  async get(userId: string): Promise<WishlistDto> {
    const entries = await this.repo.list(userId)
    const records = new Map((await this.listings.findByIds(entries.map((e) => e.listingId))).map((r) => [r.id, r]))
    return {
      items: entries.flatMap((e) => {
        const record = records.get(e.listingId)
        return record ? [{ listingId: e.listingId, addedAt: e.addedAt.toISOString(), listing: toSummary(record) }] : []
      }),
    }
  }

  /** Idempotent: saving a listing twice is fine. */
  async add(userId: string, listingId: number): Promise<void> {
    if (!(await this.repo.existingListings([listingId])).length) throw notFound('Listing')
    await this.ensureRoom(userId, 1)
    await this.repo.add(userId, [listingId], this.now())
  }

  /** Idempotent: removing a listing that isn't saved is fine. */
  async remove(userId: string, listingId: number): Promise<void> {
    await this.repo.remove(userId, listingId)
  }

  /** Adds what the browser saved before sign-in. Unknown ids are skipped; whatever would pass the limit is dropped. */
  async merge(userId: string, listingIds: number[]): Promise<WishlistDto> {
    const valid = await this.repo.existingListings([...new Set(listingIds)])
    const room = Math.max(0, WISHLIST_MAX - (await this.repo.count(userId)))
    await this.repo.add(userId, valid.slice(0, room), this.now())
    return this.get(userId)
  }

  private async ensureRoom(userId: string, adding: number) {
    if ((await this.repo.count(userId)) + adding > WISHLIST_MAX) {
      throw unprocessable('WISHLIST_FULL', `A wishlist holds up to ${WISHLIST_MAX} stays. Remove some first.`)
    }
  }
}
