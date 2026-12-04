import { Link } from 'react-router-dom'
import { useTrips } from '../state/TripsContext'
import { useListings } from '../hooks/useListings'
import { formatPrice } from '../lib/booking'
import { formatDate } from '../lib/dates'
import { ListingCard } from '../components/ListingCard'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'

export function TripsPage() {
  const { bookings, wishlist, dispatch } = useTrips()
  const listingsState = useListings()
  const saved = listingsState.status === 'ready' ? listingsState.data.listings.filter((l) => wishlist.includes(l.id)) : []

  return (
    <main className="page stack" style={{ gap: 'var(--space-6)' }}>
      <section className="stack">
        <h1>Trips</h1>
        {bookings.length === 0 ? (
          <StateMessage title="No trips booked yet">
            <Link to="/" className="btn btn--primary">Start exploring</Link>
          </StateMessage>
        ) : (
          bookings.map((b) => (
            <article key={b.id} className="panel row" style={{ justifyContent: 'space-between', boxShadow: 'none' }}>
              <div className="stack" style={{ gap: 'var(--space-1)' }}>
                <Link to={`/listings/${b.listingId}`}><h3>{b.listingTitle}</h3></Link>
                <span className="muted">{formatDate(b.checkIn)} to {formatDate(b.checkOut)} · {b.nights} {b.nights === 1 ? 'night' : 'nights'} · {b.guests} {b.guests === 1 ? 'guest' : 'guests'}</span>
                <strong>{formatPrice(b.total)}</strong>
              </div>
              <Button variant="ghost" onClick={() => dispatch({ type: 'cancel', bookingId: b.id })}>Cancel</Button>
            </article>
          ))
        )}
      </section>

      <section className="stack">
        <h2>Wishlist</h2>
        {saved.length === 0 ? (
          <p className="muted">Tap ♡ on a stay to save it here.</p>
        ) : (
          <div className="grid">{saved.map((l) => <ListingCard key={l.id} listing={l} />)}</div>
        )}
      </section>
    </main>
  )
}
