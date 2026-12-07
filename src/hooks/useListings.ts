import { useCallback, useEffect, useRef, useState } from 'react'
import type { ListingDto, ListingSummaryDto, SortKey } from '@staynest/shared'
import { ApiError, errorMessage } from '../api/client'
import { listingsApi, type ListingFacets } from '../api/endpoints'

/** Data hooks for listings. Every one of them cancels its request when the page moves on, so stale answers never land. */

export interface SearchFilters {
  q: string
  type: string
  guests: number
  sort: SortKey
}

export type SearchState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: ListingSummaryDto[]; nextCursor: string | null; loadingMore: boolean; moreError: string }

const PAGE_SIZE = 24
/** Typing in the search box waits this long before asking the API. */
const TYPING_DELAY_MS = 250

export function useListingSearch(filters: SearchFilters) {
  const [state, setState] = useState<SearchState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const query = useDebounced(filters.q.trim(), TYPING_DELAY_MS)
  const { type, guests, sort } = filters
  const moreController = useRef<AbortController | null>(null)

  const params = useCallback(
    (cursor?: string) => ({
      q: query || undefined,
      type: type || undefined,
      guests: guests || undefined,
      sort: sort === 'recommended' ? undefined : sort,
      limit: PAGE_SIZE,
      cursor,
    }),
    [query, type, guests, sort],
  )

  useEffect(() => {
    const controller = new AbortController()
    moreController.current?.abort()
    setState((s) => (s.status === 'ready' ? s : { status: 'loading' }))
    listingsApi
      .search(params(), controller.signal)
      .then((page) => setState({ status: 'ready', items: page.items, nextCursor: page.nextCursor, loadingMore: false, moreError: '' }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', message: errorMessage(error) })
      })
    return () => controller.abort()
  }, [params, attempt])

  const loadMore = useCallback(() => {
    if (state.status !== 'ready' || !state.nextCursor || state.loadingMore) return
    const controller = new AbortController()
    moreController.current = controller
    setState({ ...state, loadingMore: true, moreError: '' })
    listingsApi
      .search(params(state.nextCursor), controller.signal)
      .then((page) =>
        setState((s) =>
          s.status === 'ready'
            ? { status: 'ready', items: [...s.items, ...page.items], nextCursor: page.nextCursor, loadingMore: false, moreError: '' }
            : s,
        ),
      )
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        // An old cursor (e.g. after a deploy) cannot be resumed: start the list again.
        if (error instanceof ApiError && error.code === 'INVALID_CURSOR') return setAttempt((n) => n + 1)
        setState((s) => (s.status === 'ready' ? { ...s, loadingMore: false, moreError: errorMessage(error) } : s))
      })
  }, [state, params])

  const retry = useCallback(() => {
    setState({ status: 'loading' })
    setAttempt((n) => n + 1)
  }, [])

  /** True while the shown results belong to an older search than the one in the box. */
  const stale = query !== filters.q.trim()
  return { state, loadMore, retry, stale }
}

let facetsRequest: Promise<ListingFacets> | null = null

/** The type dropdown's options. Fetched once per visit; an empty list until it arrives (or if it fails). */
export function useFacets(): ListingFacets {
  const [facets, setFacets] = useState<ListingFacets>({ types: [], cities: [] })
  useEffect(() => {
    let active = true
    facetsRequest ??= listingsApi.facets()
    facetsRequest
      .then((f) => active && setFacets(f))
      .catch(() => {
        facetsRequest = null
      })
    return () => {
      active = false
    }
  }, [])
  return facets
}

export type ListingState =
  | { status: 'loading' }
  | { status: 'notFound' }
  | { status: 'error'; message: string }
  | { status: 'ready'; listing: ListingDto }

/** One listing with its calendar. `reload` fetches it again, e.g. after someone else took the dates. */
export function useListing(id: number) {
  const [state, setState] = useState<ListingState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!Number.isInteger(id) || id <= 0) {
      setState({ status: 'notFound' })
      return
    }
    // A different listing shows a skeleton; a reload of the same one keeps it on screen until the new copy arrives.
    setState((s) => (s.status === 'ready' && s.listing.id === id ? s : { status: 'loading' }))
    const controller = new AbortController()
    listingsApi
      .get(id, controller.signal)
      .then((listing) => setState({ status: 'ready', listing }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState(error instanceof ApiError && error.status === 404 ? { status: 'notFound' } : { status: 'error', message: errorMessage(error) })
      })
    return () => controller.abort()
  }, [id, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, reload }
}

function useDebounced<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}
