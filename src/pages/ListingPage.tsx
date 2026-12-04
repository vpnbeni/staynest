import { useCallback, useMemo, useRef, useState } from 'react'
import { useDismiss } from '../hooks/useDismiss'
import { DateRangeCalendar } from '../components/DateRangeCalendar'
import { GuestPicker } from '../components/GuestPicker'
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
  const [calendarOpen, setCalendarOpen] = useState(false)
  const calendarRef = useRef<HTMLDivElement>(null)
  const closeCalendar = useCallback(() => setCalendarOpen(false), [])
  useDismiss(calendarRef, calendarOpen, closeCalendar)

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
      <div className="dropdown" ref={calendarRef}>
        <div className="booking-box">
          <div className="booking-box__dates">
            <button type="button" className={`booking-box__cell ${calendarOpen && !checkIn ? 'is-active' : ''}`} onClick={() => setCalendarOpen(true)}>
              <span>Check-in</span>
              <span>{checkIn ? formatDate(checkIn) : 'Add date'}</span>
            </button>
            <button type="button" className={`booking-box__cell ${calendarOpen && checkIn && !checkOut ? 'is-active' : ''}`} onClick={() => setCalendarOpen(true)}>
              <span>Checkout</span>
              <span>{checkOut ? formatDate(checkOut) : 'Add date'}</span>
            </button>
          </div>
          <GuestPicker variant="box" value={guests} min={1} max={listing.maxGuests} onChange={setGuests} />
        </div>
        {calendarOpen && (
          <div className="popover calendar-popover" role="dialog" aria-label="Choose dates">
            <DateRangeCalendar
              checkIn={checkIn}
              checkOut={checkOut}
              blocked={blocked}
              today={today}
              onChange={(dates) => {
                setCheckIn(dates.checkIn)
                setCheckOut(dates.checkOut)
              }}
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" onClick={closeCalendar}>Close</Button>
            </div>
          </div>
        )}
      </div>

      <Button block disabled={!result.ok} onClick={reserve}>{result.ok ? 'Reserve' : 'Check availability'}</Button>

      {result.ok ? (
        <>
          <p className="fine-print">You won't be charged yet</p>
          <div className="price-line">
            <span style={{ textDecoration: 'underline' }}>{formatPrice(listing.pricePerNight ?? 0)} × {result.nights} {result.nights === 1 ? 'night' : 'nights'}</span>
            <span>{formatPrice(result.total)}</span>
          </div>
          <hr className="divider" style={{ margin: 0 }} />
          <div className="price-line price-line--total">
            <span>Total</span>
            <span>{formatPrice(result.total)}</span>
          </div>
        </>
      ) : (
        (datesPicked || listing.pricePerNight === null) && <p className="state--error" role="alert" style={{ fontSize: 'var(--font-size-sm)' }}>{result.reason}</p>
      )}
    </aside>
  )
}
