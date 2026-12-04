import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ListingDto, ListingPage } from '@staynest/shared'
import { encodeCursor } from '../src/lib/cursor'
import { testApp } from './helpers'

type Built = Awaited<ReturnType<typeof testApp>>
let built: Built | undefined
const setup = async (...args: Parameters<typeof testApp>) => (built = await testApp(...args))
afterEach(async () => {
  await built?.app.close()
  built = undefined
})

/** Walks every page of a search and returns all ids in order. */
async function allIds(app: Built['app'], query: string) {
  const ids: number[] = []
  let cursor: string | null = null
  for (let guard = 0; guard < 50; guard++) {
    const url: string = `/v1/listings?limit=7&${query}${cursor ? `&cursor=${cursor}` : ''}`
    const res = await app.inject({ url })
    expect(res.statusCode, res.body).toBe(200)
    const page: ListingPage = res.json()
    ids.push(...page.items.map((i) => i.id))
    cursor = page.nextCursor
    if (!cursor) return ids
  }
  throw new Error('pagination did not end')
}

describe('GET /v1/listings', () => {
  it('returns the cleaned listings in the same shape the web app uses, without booked ranges', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings?limit=50' })
    expect(res.statusCode).toBe(200)
    const page: ListingPage = res.json()
    expect(page.items).toHaveLength(30) // 31 rows, one duplicate id dropped
    expect(page.nextCursor).toBeNull()
    expect(page.items[0]).toMatchObject({ id: 1, pricePerNight: 6800, currency: 'INR', maxGuests: 6, cancellationPolicy: { code: 'moderate' } })
    expect(page.items[0]).not.toHaveProperty('bookedRanges')
    expect(page.items.find((l) => l.id === 15)?.pricePerNight).toBeNull()
  })

  it.each(['recommended', 'price-asc', 'price-desc', 'rating'])('pages through every listing exactly once (sort=%s)', async (sort) => {
    const { app } = await setup()
    const ids = await allIds(app, `sort=${sort}`)
    expect(ids).toHaveLength(30)
    expect(new Set(ids).size).toBe(30)
  })

  it('sorts by price with unpriced listings last in both directions', async () => {
    const { app } = await setup()
    for (const sort of ['price-asc', 'price-desc']) {
      const items = (await app.inject({ url: `/v1/listings?limit=50&sort=${sort}` })).json<ListingPage>().items
      const prices = items.map((i) => i.pricePerNight)
      expect(prices.at(-1)).toBeNull()
      const priced = prices.filter((p): p is number => p !== null)
      expect(priced).toEqual([...priced].sort((a, b) => (sort === 'price-asc' ? a - b : b - a)))
    }
  })

  it('filters by text, type and guests', async () => {
    const { app, data } = await setup()
    const items = (await app.inject({ url: '/v1/listings?limit=50&q=GOA&type=Villa&guests=4' })).json<ListingPage>().items
    const expected = data.filter((l) => (l.city.toLowerCase().includes('goa') || l.title.toLowerCase().includes('goa')) && l.type === 'Villa' && l.maxGuests >= 4)
    expect(items.map((i) => i.id)).toEqual(expected.map((l) => l.id))
  })

  it('treats empty query values as not given', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings?q=&type=&guests=&sort=' })
    expect(res.statusCode).toBe(200)
    expect(res.json<ListingPage>().items).toHaveLength(20)
  })

  it('hides listings taken on the requested dates, but not ones that only touch them', async () => {
    const { app } = await setup()
    const ids = async (checkIn: string, checkOut: string) =>
      (await app.inject({ url: `/v1/listings?limit=50&checkIn=${checkIn}&checkOut=${checkOut}` })).json<ListingPage>().items.map((i) => i.id)
    // Listing 1 is taken 21–25 Dec.
    expect(await ids('2026-12-22', '2026-12-23')).not.toContain(1)
    expect(await ids('2026-12-25', '2026-12-27')).toContain(1) // check-in on their check-out day
    expect(await ids('2026-12-18', '2026-12-21')).toContain(1) // check-out on their check-in day
  })

  it('rejects bad input with a VALIDATION_ERROR listing each field', async () => {
    const { app } = await setup()
    const cases = ['guests=abc', 'guests=0', 'checkIn=2026-12-10', 'checkIn=2026-12-10&checkOut=2026-12-09', 'checkIn=2026-02-30&checkOut=2026-03-02', 'limit=500', 'sort=cheap', 'admin=1']
    for (const query of cases) {
      const res = await app.inject({ url: `/v1/listings?${query}` })
      expect(res.statusCode, query).toBe(400)
      expect(res.json().error.code, query).toBe('VALIDATION_ERROR')
      expect(res.json().error.details.length, query).toBeGreaterThan(0)
    }
  })

  it('rejects a forged cursor and a cursor from another sort order', async () => {
    const { app } = await setup()
    expect((await app.inject({ url: '/v1/listings?cursor=not-a-cursor' })).json().error.code).toBe('INVALID_CURSOR')
    const priceCursor = encodeCursor({ sort: 'price-asc', value: 100, id: 3 })
    const res = await app.inject({ url: `/v1/listings?sort=rating&cursor=${priceCursor}` })
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe('INVALID_CURSOR')
  })

  it('serves a repeated search from the cache', async () => {
    const { app, repo } = await setup()
    const spy = vi.spyOn(repo, 'search')
    await app.inject({ url: '/v1/listings?q=goa' })
    await app.inject({ url: '/v1/listings?q=GOA' }) // same search, different case
    expect(spy).toHaveBeenCalledTimes(1)
  })
})

describe('GET /v1/listings/facets', () => {
  it('lists the types and cities for the filter dropdowns', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings/facets' })
    expect(res.json().types).toEqual(['Apartment', 'Cottage', 'Homestay', 'Treehouse', 'Villa'])
    expect(res.json().cities).toContain('Goa')
  })
})

describe('GET /v1/listings/:id', () => {
  it('returns the listing with taken ranges from today on, merged', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings/1' })
    expect(res.statusCode).toBe(200)
    const listing = res.json<ListingDto>()
    expect(listing.bookedRanges).toEqual([
      { from: '2026-12-21', to: '2026-12-25' },
      { from: '2027-01-22', to: '2027-01-26' },
    ])
    expect(listing.host).toEqual({ name: expect.any(String), superhost: expect.any(Boolean) })
  })

  it('answers 404 for an unknown id and 400 for a non-numeric one', async () => {
    const { app } = await setup()
    expect((await app.inject({ url: '/v1/listings/9999' })).json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Listing was not found.' } })
    expect((await app.inject({ url: '/v1/listings/abc' })).statusCode).toBe(400)
    expect((await app.inject({ url: '/v1/listings/1e3' })).statusCode).toBe(404)
  })
})

describe('GET /v1/listings/:id/availability', () => {
  it('returns only the taken ranges inside the window', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings/1/availability?from=2026-12-01&to=2026-12-31' })
    expect(res.json()).toEqual({ listingId: 1, from: '2026-12-01', to: '2026-12-31', unavailable: [{ from: '2026-12-21', to: '2026-12-25' }] })
  })

  it('caps the window at 366 days', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/listings/1/availability?from=2026-01-01&to=2027-06-01' })
    expect(res.json().error.code).toBe('RANGE_TOO_LONG')
  })
})

describe('GET /v1/listings/:id/quote', () => {
  const quote = async (app: Built['app'], id: number, q: string) => app.inject({ url: `/v1/listings/${id}/quote?${q}` })

  it('prices a free stay', async () => {
    const { app } = await setup()
    const res = await quote(app, 1, 'checkIn=2026-12-10&checkOut=2026-12-13&guests=2')
    expect(res.statusCode, res.body).toBe(200)
    expect(res.json()).toMatchObject({ nights: 3, pricePerNight: 6800, total: 20400, currency: 'INR', cancellationPolicy: { code: 'moderate' } })
  })

  it.each([
    ['taken dates', 1, 'checkIn=2026-12-20&checkOut=2026-12-22&guests=2', 'STAY_NOT_BOOKABLE', 'already booked'],
    ['a past check-in', 1, 'checkIn=2026-12-01&checkOut=2026-12-05&guests=2', 'STAY_NOT_BOOKABLE', 'past'],
    ['too many guests', 1, 'checkIn=2026-12-10&checkOut=2026-12-12&guests=7', 'STAY_NOT_BOOKABLE', 'up to 6 guests'],
    ['no price', 15, 'checkIn=2026-12-10&checkOut=2026-12-12&guests=1', 'STAY_NOT_BOOKABLE', 'no price'],
    ['over 90 nights', 2, 'checkIn=2027-03-01&checkOut=2027-06-15&guests=1', 'STAY_TOO_LONG', '90 nights'],
    ['over a year ahead', 2, 'checkIn=2028-01-10&checkOut=2028-01-12&guests=1', 'TOO_FAR_AHEAD', '365 days'],
  ])('refuses %s with a readable reason', async (_name, id, q, code, text) => {
    const { app } = await setup()
    const res = await quote(app, id, q)
    expect(res.statusCode).toBe(422)
    expect(res.json().error.code).toBe(code)
    expect(res.json().error.message).toContain(text)
  })

  it('uses today in the listing time zone, not the server clock', async () => {
    // 20:00 UTC on 4 Dec is already 5 Dec in India, so a 4 Dec check-in is in the past there.
    const { app } = await setup({ now: () => new Date('2026-12-04T20:00:00Z') })
    const res = await quote(app, 1, 'checkIn=2026-12-04&checkOut=2026-12-06&guests=1')
    expect(res.json().error.message).toContain('past')
  })
})

describe('cross-cutting behaviour', () => {
  it('rate limits per client with a 429 envelope and Retry-After, but never health checks', async () => {
    const { app } = await setup({}, { RATE_LIMIT_MAX: 3 })
    for (let i = 0; i < 3; i++) expect((await app.inject({ url: '/v1/listings' })).statusCode).toBe(200)
    const limited = await app.inject({ url: '/v1/listings' })
    expect(limited.statusCode).toBe(429)
    expect(limited.json().error.code).toBe('RATE_LIMITED')
    expect(limited.headers['retry-after']).toBeDefined()
    expect((await app.inject({ url: '/healthz' })).statusCode).toBe(200)
  })

  it('answers unknown routes with the error envelope and echoes a request id', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/v1/nope' })
    expect(res.statusCode).toBe(404)
    expect(res.json().error.code).toBe('ROUTE_NOT_FOUND')
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('keeps an incoming request id so a request can be traced across services', async () => {
    const { app } = await setup()
    const res = await app.inject({ url: '/healthz', headers: { 'x-request-id': 'trace-123' } })
    expect(res.headers['x-request-id']).toBe('trace-123')
  })

  it('reports 503 from /readyz when a dependency is down', async () => {
    const { app } = await setup({ healthChecks: { postgres: async () => {}, redis: async () => Promise.reject(new Error('down')) } })
    const res = await app.inject({ url: '/readyz' })
    expect(res.statusCode).toBe(503)
    expect(res.json()).toEqual({ status: 'unavailable', checks: { postgres: 'ok', redis: 'failed' } })
  })

  it('sends security headers and allows only the configured browser origin', async () => {
    const { app } = await setup()
    const ok = await app.inject({ url: '/v1/listings', headers: { origin: 'http://localhost:5173' } })
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(ok.headers['x-content-type-options']).toBe('nosniff')
    const other = await app.inject({ url: '/v1/listings', headers: { origin: 'https://evil.example' } })
    expect(other.headers['access-control-allow-origin']).toBeUndefined()
  })
})
