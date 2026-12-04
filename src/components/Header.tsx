import { Link, NavLink } from 'react-router-dom'

export function Header() {
  return (
    <header className="header">
      <div className="header__inner">
        <Link to="/" className="header__logo">staynest</Link>
        <nav className="header__nav">
          <NavLink to="/" end className="header__link">Explore</NavLink>
          <NavLink to="/trips" className="header__link">Trips</NavLink>
          <NavLink to="/design" className="header__link">Design system</NavLink>
        </nav>
      </div>
    </header>
  )
}
