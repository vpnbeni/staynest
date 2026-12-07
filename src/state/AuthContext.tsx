import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { SessionDto, UserDto } from '@staynest/shared'
import { onSessionChange, refreshSession, setSession } from '../api/client'
import { authApi } from '../api/endpoints'

export type AuthState =
  | { status: 'loading' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; user: UserDto }

interface AuthContextValue {
  auth: AuthState
  /** Call with the session a sign-in, sign-up confirmation or refresh returned. */
  startSession: (session: SessionDto) => void
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | null>(null)

/**
 * Who is signed in. On load it tries the refresh cookie once, so a signed-in guest stays signed in across reloads
 * without the access token ever touching localStorage.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ status: 'loading' })

  useEffect(() => {
    const stop = onSessionChange((session) => setAuth(session ? { status: 'signedIn', user: session.user } : { status: 'signedOut' }))
    // A failure here (API down) leaves the guest signed out; listings still load if the API comes back.
    refreshSession().catch(() => setAuth({ status: 'signedOut' }))
    return stop
  }, [])

  const startSession = useCallback((session: SessionDto) => setSession(session), [])

  const signOut = useCallback(async () => {
    try {
      await authApi.logout()
    } finally {
      setSession(null)
    }
  }, [])

  const value = useMemo(() => ({ auth, startSession, signOut }), [auth, startSession, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>')
  return ctx
}
