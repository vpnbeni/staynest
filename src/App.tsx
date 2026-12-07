import type { ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { safeNext } from './lib/forms'
import { Header } from './components/Header'
import { StateMessage } from './components/ui/StateMessage'
import { AuthProvider, useAuth } from './state/AuthContext'
import { WishlistProvider } from './state/WishlistContext'
import { ExplorePage } from './pages/ExplorePage'
import { ListingPage } from './pages/ListingPage'
import { TripsPage } from './pages/TripsPage'
import { DesignSystemPage } from './pages/DesignSystemPage'
import { SignInPage } from './pages/auth/SignInPage'
import { SignUpPage } from './pages/auth/SignUpPage'
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage'

export default function App() {
  return (
    <AuthProvider>
      <WishlistProvider>
        <BrowserRouter>
          <Header />
          <Routes>
            <Route path="/" element={<ExplorePage />} />
            <Route path="/listings/:id" element={<ListingPage />} />
            <Route path="/trips" element={<RequireAuth><TripsPage /></RequireAuth>} />
            <Route path="/signin" element={<GuestOnly><SignInPage /></GuestOnly>} />
            <Route path="/signup" element={<GuestOnly><SignUpPage /></GuestOnly>} />
            <Route path="/forgot-password" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
            <Route path="/design" element={<DesignSystemPage />} />
            <Route
              path="*"
              element={
                <main className="page">
                  <StateMessage title="Page not found"><Link to="/" className="btn btn--secondary">Back to all stays</Link></StateMessage>
                </main>
              }
            />
          </Routes>
        </BrowserRouter>
      </WishlistProvider>
    </AuthProvider>
  )
}

/** Sends a signed-out guest to sign in, then back here. */
function RequireAuth({ children }: { children: ReactNode }) {
  const { auth } = useAuth()
  const location = useLocation()
  if (auth.status === 'loading') return <main className="page"><div className="skeleton" style={{ height: 240 }} /></main>
  if (auth.status === 'signedOut') {
    return <Navigate to={`/signin?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  }
  return children
}

/** The sign-in pages have nothing to do for someone already signed in: send them where they were going. */
function GuestOnly({ children }: { children: ReactNode }) {
  const { auth } = useAuth()
  const [params] = useSearchParams()
  if (auth.status === 'signedIn') return <Navigate to={safeNext(params.get('next'))} replace />
  return children
}
