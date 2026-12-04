import { createContext, useContext, useEffect, useReducer, type ReactNode } from 'react'
import type { Booking } from '../types'

/**
 * Guest-owned state: bookings and wishlist. Small, shared by a few pages, and must survive a refresh,
 * so it is a Context + useReducer saved to localStorage. Listings themselves are read-only and not kept here.
 */
interface TripsState {
  bookings: Booking[]
  wishlist: number[]
}

type Action =
  | { type: 'book'; booking: Booking }
  | { type: 'cancel'; bookingId: string }
  | { type: 'toggleWishlist'; listingId: number }

const STORAGE_KEY = 'staynest:trips:v1'
const EMPTY: TripsState = { bookings: [], wishlist: [] }

function reducer(state: TripsState, action: Action): TripsState {
  switch (action.type) {
    case 'book':
      return { ...state, bookings: [action.booking, ...state.bookings] }
    case 'cancel':
      return { ...state, bookings: state.bookings.filter((b) => b.id !== action.bookingId) }
    case 'toggleWishlist':
      return {
        ...state,
        wishlist: state.wishlist.includes(action.listingId)
          ? state.wishlist.filter((id) => id !== action.listingId)
          : [...state.wishlist, action.listingId],
      }
  }
}

/** localStorage can be empty, corrupted, or blocked (private mode). Any of those starts fresh instead of crashing. */
function loadState(): TripsState {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (saved && Array.isArray(saved.bookings) && Array.isArray(saved.wishlist)) return saved as TripsState
  } catch {
    // fall through to empty state
  }
  return EMPTY
}

interface TripsContextValue extends TripsState {
  dispatch: React.Dispatch<Action>
}

const TripsContext = createContext<TripsContextValue | null>(null)

export function TripsProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, loadState)

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
    } catch {
      // Storage full or blocked: the app keeps working for this session.
    }
  }, [state])

  return <TripsContext.Provider value={{ ...state, dispatch }}>{children}</TripsContext.Provider>
}

export function useTrips(): TripsContextValue {
  const ctx = useContext(TripsContext)
  if (!ctx) throw new Error('useTrips must be used inside <TripsProvider>')
  return ctx
}
