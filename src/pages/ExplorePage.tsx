import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Listing } from '../types'
import { useListings } from '../hooks/useListings'
import { ListingCard } from '../components/ListingCard'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'

const NO_LISTINGS: Listing[] = []

type SortKey = 'recommended' | 'price-asc' | 'price-desc' | 'rating'

/** Listings with no price always go last, whichever way price is sorted. */
const sorters: Record<SortKey, (a: Listing, b: Listing) => number> = {
  recommended: () => 0,
  'price-asc': (a, b) => (a.pricePerNight ?? Infinity) - (b.pricePerNight ?? Infinity),
  'price-desc': (a, b) => (b.pricePerNight ?? -Infinity) - (a.pricePerNight ?? -Infinity),
  rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1),
}

export function ExplorePage() {
  const state = useListings()
  // Filters live in the URL: they survive refresh and back, and a search can be shared as a link.
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const type = params.get('type') ?? ''
  const guests = Number(params.get('guests') ?? '') || 0
  const sort = (params.get('sort') as SortKey) in sorters ? (params.get('sort') as SortKey) : 'recommended'

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const listings = state.status === 'ready' ? state.data.listings : NO_LISTINGS
  const types = useMemo(() => [...new Set(listings.map((l) => l.type))].sort(), [listings])

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    return listings
      .filter((l) => !q || l.title.toLowerCase().includes(q) || l.city.toLowerCase().includes(q))
      .filter((l) => !type || l.type === type)
      .filter((l) => !guests || l.maxGuests >= guests)
      .sort(sorters[sort])
  }, [listings, query, type, guests, sort])

  if (state.status === 'loading') {
    return (
      <main className="page grid" aria-busy="true">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '1 / 1.3' }} />)}
      </main>
    )
  }
  if (state.status === 'error') {
    return (
      <main className="page">
        <StateMessage kind="error" title="We couldn't load stays">{state.message}</StateMessage>
      </main>
    )
  }

  return (
    <main className="page">
      <div className="toolbar">
        <label className="field" style={{ flex: '1 1 220px' }}>
          Where
          <input className="input" type="search" placeholder="Search city or title" value={query} onChange={(e) => update('q', e.target.value)} />
        </label>
        <label className="field">
          Type
          <select className="input" value={type} onChange={(e) => update('type', e.target.value)}>
            <option value="">Any type</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="field">
          Guests
          <input className="input" type="number" min={1} style={{ width: 90 }} value={guests || ''} onChange={(e) => update('guests', e.target.value)} />
        </label>
        <label className="field">
          Sort
          <select className="input" value={sort} onChange={(e) => update('sort', e.target.value === 'recommended' ? '' : e.target.value)}>
            <option value="recommended">Recommended</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
            <option value="rating">Top rated</option>
          </select>
        </label>
      </div>

      <p className="muted" style={{ marginBottom: 'var(--space-4)' }}>{results.length} {results.length === 1 ? 'stay' : 'stays'}</p>

      {results.length === 0 ? (
        <StateMessage title="No stays match your filters">
          <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>
        </StateMessage>
      ) : (
        <div className="grid">
          {results.map((listing) => <ListingCard key={listing.id} listing={listing} />)}
        </div>
      )}
    </main>
  )
}
