import { useEffect, useState } from 'react'
import { parseListings, type ParseResult } from '../data/parseListings'

export type ListingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: ParseResult }

// Loaded once and shared by every page. A dynamic import stands in for a fetch, so the
// loading and error paths are real. Swapping it for fetch('/api/listings') only changes this line.
let request: Promise<ParseResult> | null = null

function loadListings(): Promise<ParseResult> {
  request ??= import('../data/listings.json').then((module) => {
    const result = parseListings(module.default)
    if (result.warnings.length) console.warn('[listings] data issues:', result.warnings)
    return result
  })
  return request
}

export function useListings(): ListingsState {
  const [state, setState] = useState<ListingsState>({ status: 'loading' })

  useEffect(() => {
    let active = true
    loadListings()
      .then((data) => active && setState({ status: 'ready', data }))
      .catch((error: unknown) => {
        request = null // allow a retry on the next mount
        if (active) setState({ status: 'error', message: error instanceof Error ? error.message : 'Unknown error' })
      })
    return () => {
      active = false
    }
  }, [])

  return state
}
