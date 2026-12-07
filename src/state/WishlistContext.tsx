import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorMessage } from '../api/client'
import { wishlistApi } from '../api/endpoints'
import { useAuth } from './AuthContext'

/**
 * Saved stays. Signed in, the API holds them. Signed out, the browser does (localStorage), and they are merged into
 * the account at the next sign-in so nothing saved earlier is lost.
 */
interface WishlistContextValue {
  ids: ReadonlySet<number>
  toggle: (listingId: number) => void
  /** Bumps whenever the server list changes, so pages showing the full list know to reload it. */
  version: number
}

const STORAGE_KEY = 'staynest:wishlist:v1'
/** The pre-API app kept bookings and wishlist together here. Only the wishlist is still meaningful. */
const LEGACY_KEY = 'staynest:trips:v1'
const MERGE_MAX = 100

function readLocal(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(saved)) return saved.filter((id): id is number => Number.isInteger(id) && id > 0)
    const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null')
    if (legacy && Array.isArray(legacy.wishlist)) {
      const ids = legacy.wishlist.filter((id: unknown): id is number => Number.isInteger(id) && (id as number) > 0)
      writeLocal(ids)
      localStorage.removeItem(LEGACY_KEY)
      return ids
    }
  } catch {
    // Corrupt or blocked storage: start empty.
  }
  return []
}

function writeLocal(ids: number[]) {
  try {
    if (ids.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(ids))
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage full or blocked: keeps working for this visit.
  }
}

const WishlistContext = createContext<WishlistContextValue | null>(null)

export function WishlistProvider({ children }: { children: ReactNode }) {
  const { auth } = useAuth()
  const userId = auth.status === 'signedIn' ? auth.user.id : null
  const [ids, setIds] = useState<Set<number>>(() => new Set(readLocal()))
  const [version, setVersion] = useState(0)
  const [notice, setNotice] = useState('')
  const signedIn = useRef(false)

  // Load the account's list at sign-in (merging what this browser saved first); fall back to the browser's at sign-out.
  useEffect(() => {
    if (auth.status === 'loading') return
    if (!userId) {
      signedIn.current = false
      setIds(new Set(readLocal()))
      return
    }
    signedIn.current = true
    const controller = new AbortController()
    const local = readLocal().slice(0, MERGE_MAX)
    const load = local.length ? wishlistApi.merge(local) : wishlistApi.list(controller.signal)
    load
      .then((list) => {
        if (local.length) writeLocal([])
        if (!controller.signal.aborted) {
          setIds(new Set(list.items.map((item) => item.listingId)))
          setVersion((v) => v + 1)
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setNotice(errorMessage(error) || 'Could not load your wishlist.')
      })
    return () => controller.abort()
  }, [auth.status, userId])

  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 5000)
    return () => clearTimeout(timer)
  }, [notice])

  // Kept in step with `ids` so toggle reads the latest set without running side effects inside a state updater
  // (React may call updaters twice).
  const idsRef = useRef(ids)
  idsRef.current = ids

  const toggle = useCallback((listingId: number) => {
    const adding = !idsRef.current.has(listingId)
    const flip = (current: Set<number>, add: boolean) => {
      const next = new Set(current)
      if (add) next.add(listingId)
      else next.delete(listingId)
      return next
    }
    const next = flip(idsRef.current, adding)
    idsRef.current = next
    setIds(next)

    if (!signedIn.current) {
      writeLocal([...next])
      return
    }
    // Optimistic: show it at once, put it back if the API refuses.
    ;(adding ? wishlistApi.add(listingId) : wishlistApi.remove(listingId))
      .then(() => setVersion((v) => v + 1))
      .catch((error: unknown) => {
        setIds((latest) => flip(latest, !adding))
        setNotice(errorMessage(error) || 'Could not update your wishlist.')
      })
  }, [])

  const value = useMemo(() => ({ ids, toggle, version }), [ids, toggle, version])
  return (
    <WishlistContext.Provider value={value}>
      {children}
      {notice && <div className="toast" role="alert">{notice}</div>}
    </WishlistContext.Provider>
  )
}

export function useWishlist(): WishlistContextValue {
  const ctx = useContext(WishlistContext)
  if (!ctx) throw new Error('useWishlist must be used inside <WishlistProvider>')
  return ctx
}
