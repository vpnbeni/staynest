import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import type { Listing } from '../types'
import { useListings } from '../hooks/useListings'
import { useTrips } from '../state/TripsContext'
import { checkStay, formatPrice } from '../lib/booking'
import { formatDate, todayISO } from '../lib/dates'
import { ListingImage } from '../components/ListingImage'
import { Rating } from '../components/Rating'
import { WishlistButton } from '../components/WishlistButton'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'

export function ListingPage() {
  const { id } = useParams()
  const state = useListings()

  if (state.status === 'loading') return <main className="page"><div className="skeleton" style={{ height: 420 }} /></main>
  if (state.status === 'error') return <main className="page"><StateMessage kind="error" title="We couldn't load this stay">{state.message}</StateMessage></main>

  const listing = state.data.listings.find((l) => l.id === Number(id))
  if (!listing) {
    return (
      <main className="page">
        <StateMessage title="This stay doesn't exist"><Link to="/" className="btn btn--secondary">Back to all stays</Link></StateMessage>
      </main>
    )
  }
  return <ListingDetail listing={listing} />
}

function ListingDetail({ listing }: { listing: Listing }) {
  return (
    <main className="page">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h1>{listing.title}</h1>
        <WishlistButton listingId={listing.id} />
      </div>
      <p className="muted" style={{ marginTop: 'var(--space-2)' }}>
        <Rating rating={listing.rating} reviewCount={listing.reviewCount} /> · {listing.city}
      </p>

      <div className="gallery">
        <div><ListingImage src={listing.images[0]} alt={listing.title} /></div>
        <div><ListingImage src={listing.images[1]} alt={`${listing.title}, second photo`} /></div>
      </div>

      <div className="detail">
        <section className="stack">
          <h2>{listing.type} hosted by {listing.host.name}</h2>
          <p className="muted">Up to {listing.maxGuests} guests{listing.host.superhost ? ' · Superhost' : ''}</p>
          <hr className="divider" />
          <h3>What this place offers</h3>
          {listing.amenities.length ? (
            <ul style={{ margin: 0, paddingLeft: 'var(--space-5)', columns: 2 }}>
              {listing.amenities.map((a) => <li key={a} style={{ textTransform: 'capitalize' }}>{a}</li>)}
            </ul>
          ) : <p className="muted">No amenities listed.</p>}
          <hr className="divider" />
          <h3>Already booked</h3>
          {listing.bookedRanges.length ? (
            <ul style={{ margin: 0, paddingLeft: 'var(--space-5)' }}>
              {listing.bookedRanges.map((r) => <li key={r.from}>{formatDate(r.from)} to {formatDate(r.to)}</li>)}
            </ul>
          ) : <p className="muted">No bookings yet. Every date is open.</p>}
        </section>
        <BookingPanel listing={listing} />
      </div>
    </main>
  )
}

function BookingPanel({ listing }: { listing: Listing }) {
  const { bookings, dispatch } = useTrips()
  const navigate = useNavigate()
  const today = todayISO()
  const [checkIn, setCheckIn] = useState('')
  const [checkOut, setCheckOut] = useState('')
  const [guests, setGuests] = useState(1)

  // Dates are blocked by the host's existing bookings and by this guest's own earlier bookings of this stay.
  const blocked = useMemo(
    () => [
      ...listing.bookedRanges,
      ...bookings.filter((b) => b.listingId === listing.id).map((b) => ({ from: b.checkIn, to: b.checkOut })),
    ],
    [listing, bookings],
  )

  const result = checkStay(listing, { checkIn, checkOut, guests }, blocked, today)
  const datesPicked = checkIn !== '' && checkOut !== ''

  const reserve = () => {
    if (!result.ok || listing.pricePerNight === null) return
    dispatch({
      type: 'book',
      booking: {
        id: crypto.randomUUID(),
        listingId: listing.id,
        listingTitle: listing.title,
        city: listing.city,
        checkIn,
        checkOut,
        guests,
        nights: result.nights,
        pricePerNight: listing.pricePerNight,
        total: result.total,
        createdAt: new Date().toISOString(),
      },
    })
    navigate('/trips')
  }

  return (
    <aside className="panel stack">
      <p>
        {listing.pricePerNight === null
          ? <span className="muted">Price not available</span>
          : <><strong style={{ fontSize: 'var(--font-size-xl)' }}>{formatPrice(listing.pricePerNight)}</strong> night</>}
      </p>
      <div className="row">
        <label className="field" style={{ flex: 1 }}>
          Check-in
          <input className="input" type="date" min={today} value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
        </label>
        <label className="field" style={{ flex: 1 }}>
          Check-out
          <input className="input" type="date" min={checkIn || today} value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
        </label>
      </div>
      <label className="field">
        Guests
        <input className="input" type="number" min={1} max={listing.maxGuests} value={guests} onChange={(e) => setGuests(Number(e.target.value))} />
      </label>

      <Button block disabled={!result.ok} onClick={reserve}>Reserve</Button>

      {result.ok ? (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span>{formatPrice(listing.pricePerNight ?? 0)} × {result.nights} {result.nights === 1 ? 'night' : 'nights'}</span>
          <strong>{formatPrice(result.total)}</strong>
        </div>
      ) : (
        (datesPicked || listing.pricePerNight === null) && <p className="state--error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>{result.reason}</p>
      )}
    </aside>
  )
}
