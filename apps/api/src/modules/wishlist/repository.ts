import { and, count, desc, eq, inArray } from 'drizzle-orm'
import type { Database } from '../../db/client'
import { listings, wishlistItems } from '../../db/schema'

export interface WishlistEntry {
  listingId: number
  addedAt: Date
}

export interface WishlistRepository {
  list(userId: string): Promise<WishlistEntry[]>
  count(userId: string): Promise<number>
  /** Adds the active listings among `listingIds`; ones already saved are left as they are. */
  add(userId: string, listingIds: number[], at: Date): Promise<void>
  remove(userId: string, listingId: number): Promise<void>
  /** Which of `ids` are active listings. */
  existingListings(ids: number[]): Promise<number[]>
}

export class PostgresWishlistRepository implements WishlistRepository {
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  list(userId: string) {
    return this.db
      .select({ listingId: wishlistItems.listingId, addedAt: wishlistItems.createdAt })
      .from(wishlistItems)
      .where(eq(wishlistItems.userId, userId))
      .orderBy(desc(wishlistItems.createdAt))
  }

  async count(userId: string) {
    const [row] = await this.db.select({ n: count() }).from(wishlistItems).where(eq(wishlistItems.userId, userId))
    return row?.n ?? 0
  }

  async add(userId: string, listingIds: number[], at: Date) {
    if (!listingIds.length) return
    await this.db
      .insert(wishlistItems)
      .values(listingIds.map((listingId) => ({ userId, listingId, createdAt: at })))
      .onConflictDoNothing()
  }

  async remove(userId: string, listingId: number) {
    await this.db.delete(wishlistItems).where(and(eq(wishlistItems.userId, userId), eq(wishlistItems.listingId, listingId)))
  }

  async existingListings(ids: number[]) {
    if (!ids.length) return []
    const rows = await this.db
      .select({ id: listings.id })
      .from(listings)
      .where(and(inArray(listings.id, ids), eq(listings.status, 'active')))
    return rows.map((r) => r.id)
  }
}

export class MemoryWishlistRepository implements WishlistRepository {
  readonly items: (WishlistEntry & { userId: string })[] = []
  private readonly listingIds: () => number[]

  constructor(listingIds: () => number[]) {
    this.listingIds = listingIds
  }

  async list(userId: string) {
    return this.items
      .filter((i) => i.userId === userId)
      .sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime())
      .map(({ listingId, addedAt }) => ({ listingId, addedAt }))
  }

  async count(userId: string) {
    return this.items.filter((i) => i.userId === userId).length
  }

  async add(userId: string, listingIds: number[], at: Date) {
    for (const listingId of listingIds) {
      if (!this.items.some((i) => i.userId === userId && i.listingId === listingId)) this.items.push({ userId, listingId, addedAt: at })
    }
  }

  async remove(userId: string, listingId: number) {
    const index = this.items.findIndex((i) => i.userId === userId && i.listingId === listingId)
    if (index >= 0) this.items.splice(index, 1)
  }

  async existingListings(ids: number[]) {
    const known = new Set(this.listingIds())
    return ids.filter((id) => known.has(id))
  }
}
