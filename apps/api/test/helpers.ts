import { DEFAULT_CANCELLATION_POLICIES, type DateRange, type Listing } from '@staynest/shared'
import { buildApp, type AppDeps } from '../src/app'
import { MemoryAttemptCounter } from '../src/lib/attempts'
import { MemoryCache } from '../src/lib/cache'
import { MemoryJobs } from '../src/jobs/producer'
import { MemoryAuthRepository } from '../src/modules/auth/repository'
import { MemoryBookingsRepository } from '../src/modules/bookings/repository'
import { MemoryWishlistRepository } from '../src/modules/wishlist/repository'
import { MemoryListingsRepository, type ListingRecord } from '../src/modules/listings/repository'
import { loadSourceListings } from '../src/db/seedData'

/** A fixed clock: 4 Dec 2026, 10:00 in India. */
export const NOW = new Date('2026-12-04T04:30:00Z')
export const TODAY = '2026-12-04'

export const testEnv = {
  NODE_ENV: 'test' as const,
  LOG_LEVEL: 'silent' as const,
  CORS_ORIGINS: ['http://localhost:5173'],
  TRUST_PROXY_HOPS: 0,
  RATE_LIMIT_MAX: 1000,
  RATE_LIMIT_WINDOW: '1 minute',
  CACHE_TTL_LISTING_SECONDS: 300,
  CACHE_TTL_SEARCH_SECONDS: 60,
  BOOKING_REQUIRES_PAYMENT: false,
  BOOKING_HOLD_MINUTES: 15,
  AUTH_SKIP_EMAIL_VERIFICATION: false,
  JWT_ACCESS_SECRET: 'test-only-access-secret-0123456789abcdef',
  ACCESS_TOKEN_TTL_SECONDS: 900,
  REFRESH_TOKEN_TTL_DAYS: 30,
  OTP_SECRET: 'test-only-otp-secret-0123456789abcdef0000',
  COOKIE_SECURE: false,
}

const POLICY_ROTATION = ['flexible', 'moderate', 'strict']

/** The same mapping the seed script applies, so the in-memory data matches a seeded database. */
export function toRecord(l: Listing): ListingRecord {
  const policy = DEFAULT_CANCELLATION_POLICIES.find((p) => p.code === POLICY_ROTATION[l.id % 3])!
  return {
    id: l.id,
    title: l.title,
    city: l.city,
    type: l.type,
    pricePerNightPaise: l.pricePerNight === null ? null : Math.round(l.pricePerNight * 100),
    currency: 'INR',
    maxGuests: l.maxGuests,
    ratingX100: l.rating === null ? null : Math.round(l.rating * 100),
    reviewCount: l.reviewCount,
    amenities: l.amenities,
    images: l.images,
    hostName: l.host.name,
    hostSuperhost: l.host.superhost,
    timeZone: 'Asia/Kolkata',
    checkInTime: '14:00:00',
    policy: { code: policy.code, name: policy.name, description: policy.description },
  }
}

/** listings.json, cleaned and loaded into an in-memory repository. */
export async function sourceRepository() {
  const { data } = await loadSourceListings()
  const calendar = new Map<number, DateRange[]>(data.map((l) => [l.id, l.bookedRanges]))
  return { data, repo: new MemoryListingsRepository(data.map(toRecord), calendar) }
}

export async function testApp(overrides: Partial<AppDeps> = {}, env: Partial<typeof testEnv> = {}) {
  const { data, repo } = await sourceRepository()
  const auth = new MemoryAuthRepository()
  const policies = new Map(DEFAULT_CANCELLATION_POLICIES.map((p) => [p.code, p.tiers]))
  const deps: AppDeps = {
    listings: repo,
    cache: new MemoryCache(),
    auth,
    bookings: new MemoryBookingsRepository({
      listings: repo,
      policies,
      hostOf: (listingId) => `host-of-${listingId}`,
      contactOf: async (guestId) => auth.users.find((u) => u.id === guestId),
    }),
    wishlist: new MemoryWishlistRepository(() => repo.records.map((r) => r.id)),
    jobs: new MemoryJobs(),
    attempts: new MemoryAttemptCounter(),
    now: () => NOW,
    ...overrides,
  }
  const app = await buildApp({ ...testEnv, ...env }, deps)
  await app.ready()
  return {
    app,
    data,
    repo: deps.listings as MemoryListingsRepository,
    authRepo: deps.auth as MemoryAuthRepository,
    bookingsRepo: deps.bookings as MemoryBookingsRepository,
    wishlistRepo: deps.wishlist as MemoryWishlistRepository,
    cache: deps.cache as MemoryCache,
    jobs: deps.jobs as MemoryJobs,
  }
}
