import { useSearchParams } from 'react-router-dom'
import { SORT_KEYS, type SortKey } from '@staynest/shared'
import { useFacets, useListingSearch } from '../hooks/useListings'
import { ListingCard } from '../components/ListingCard'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'
import { Dropdown, type DropdownOption } from '../components/ui/Dropdown'
import { GuestPicker } from '../components/GuestPicker'

const SORT_OPTIONS: DropdownOption<SortKey>[] = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'price-asc', label: 'Price: low to high' },
  { value: 'price-desc', label: 'Price: high to low' },
  { value: 'rating', label: 'Top rated' },
]

const isSortKey = (value: string | null): value is SortKey => SORT_KEYS.includes(value as SortKey)

export function ExplorePage() {
  // Filters live in the URL: they survive refresh and back, and a search can be shared as a link.
  // The API does the filtering and sorting (listings with no price always go last).
  const [params, setParams] = useSearchParams()
  const query = params.get('q') ?? ''
  const type = params.get('type') ?? ''
  const guests = Number(params.get('guests') ?? '') || 0
  const sortParam = params.get('sort')
  const sort: SortKey = isSortKey(sortParam) ? sortParam : 'recommended'

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  const { types } = useFacets()
  const { state, loadMore, retry, stale } = useListingSearch({ q: query, type, guests, sort })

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
        <p className="muted" aria-live="polite">{resultsLabel(state)}</p>
        <Dropdown label="Sort by" value={sort} options={SORT_OPTIONS} onChange={(v) => update('sort', v === 'recommended' ? '' : v)} />
      </div>

      {state.status === 'loading' ? (
        <div className="grid" aria-busy="true">
          {Array.from({ length: 8 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '1 / 1.3' }} />)}
        </div>
      ) : state.status === 'error' ? (
        <StateMessage kind="error" title="We couldn't load stays">
          <p>{state.message}</p>
          <Button variant="secondary" onClick={retry}>Try again</Button>
        </StateMessage>
      ) : state.items.length === 0 ? (
        <StateMessage title="No stays match your filters">
          <Button variant="secondary" onClick={() => setParams({}, { replace: true })}>Clear filters</Button>
        </StateMessage>
      ) : (
        <>
          <div className="grid" style={{ opacity: stale ? 0.6 : 1, transition: 'opacity 0.15s' }}>
            {state.items.map((listing) => <ListingCard key={listing.id} listing={listing} />)}
          </div>
          {(state.nextCursor || state.moreError) && (
            <div className="stack" style={{ alignItems: 'center', marginTop: 'var(--space-6)' }}>
              {state.moreError && <p className="form-error" role="alert">{state.moreError}</p>}
              <Button variant="secondary" onClick={loadMore} disabled={state.loadingMore}>
                {state.loadingMore ? 'Loading…' : state.moreError ? 'Try again' : 'Show more stays'}
              </Button>
            </div>
          )}
        </>
      )}
    </main>
  )
}

function resultsLabel(state: ReturnType<typeof useListingSearch>['state']): string {
  if (state.status !== 'ready') return '\u00a0'
  const n = state.items.length
  return `${n}${state.nextCursor ? '+' : ''} ${n === 1 && !state.nextCursor ? 'stay' : 'stays'}`
}
