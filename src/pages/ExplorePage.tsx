import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { Listing } from '../types'
import { useListings } from '../hooks/useListings'
import { ListingCard } from '../components/ListingCard'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'
import { Dropdown, type DropdownOption } from '../components/ui/Dropdown'
import { GuestPicker } from '../components/GuestPicker'

const NO_LISTINGS: Listing[] = []

type SortKey = 'recommended' | 'price-asc' | 'price-desc' | 'rating'

const SORT_OPTIONS: DropdownOption<SortKey>[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'rating', label: 'Top rated' },
]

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
      <div className="searchbar" role="search">
        <div className="searchbar__where">
          <label className="stack" style={{ gap: 2, flex: 1 }}>
            <span className="dropdown__label">Where</span>
            <input type="search" placeholder="Search destinations" value={query} onChange={(e) => update('q', e.target.value)} />
          </label>
          {query && (
            <button type="button" className="searchbar__clear" aria-label="Clear search" onClick={() => update('q', '')}>
              <svg width="10" height="10" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round"><path d="m6 6 20 20M26 6 6 26" /></svg>
            </button>
          )}
        </div>
        <span className="searchbar__sep" />
        <Dropdown
          variant="segment"
          label="Type"
          value={type}
          options={[{ value: '', label: 'Any type' }, ...types.map((t) => ({ value: t, label: t }))]}
          onChange={(v) => update('type', v)}
        />
        <span className="searchbar__sep" />
        <GuestPicker value={guests} onChange={(n) => update('guests', n > 0 ? String(n) : '')} />
        <span className="searchbar__go" aria-hidden>
          <svg width="16" height="16" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="4"><circle cx="13" cy="13" r="10" /><path d="m21 21 8 8" /></svg>
        </span>
      </div>

      <div className="results-bar">
        <p className="muted">{results.length} {results.length === 1 ? 'stay' : 'stays'}</p>
        <Dropdown label="Sort by" value={sort} options={SORT_OPTIONS} onChange={(v) => update('sort', v === 'recommended' ? '' : v)} />
      </div>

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
