import { Link, NavLink, useLocation } from 'react-router-dom'
import { useAuth } from '../state/AuthContext'

export function Header() {
  const { auth, signOut } = useAuth()
  const location = useLocation()
  const here = location.pathname.startsWith('/signin') || location.pathname.startsWith('/signup') ? '' : `?next=${encodeURIComponent(location.pathname + location.search)}`

  return (
    <header className="header">
      <div className="header__inner">
        <Link to="/" className="header__logo">staynest</Link>
        <nav className="header__nav">
          <NavLink to="/" end className="header__link">Explore</NavLink>
          <NavLink to="/trips" className="header__link">Trips</NavLink>
          <NavLink to="/design" className="header__link">Design system</NavLink>
          {auth.status === 'signedIn' ? (
            <span className="header__user">
              <span className="muted">{auth.user.name}</span>
              <button type="button" className="link-button" onClick={() => void signOut()}>Sign out</button>
            </span>
          ) : auth.status === 'signedOut' ? (
            <NavLink to={`/signin${here}`} className="header__link">Sign in</NavLink>
          ) : null}
        </nav>
      </div>
    </header>
  )
}
