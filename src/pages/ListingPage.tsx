import { useCallback, useRef, useState } from 'react'
import { useDismiss } from '../hooks/useDismiss'
import { DateRangeCalendar } from '../components/DateRangeCalendar'
import { GuestPicker } from '../components/GuestPicker'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { isValidISODate, type ListingDto } from '@staynest/shared'
import { ApiError, errorMessage } from '../api/client'
import { bookingsApi } from '../api/endpoints'
import { useListing } from '../hooks/useListings'
import { useAuth } from '../state/AuthContext'
import { checkStay, formatPrice } from '../lib/booking'
import { formatDate, todayISO } from '../lib/dates'
import { ListingImage } from '../components/ListingImage'
import { Rating } from '../components/Rating'
import { WishlistButton } from '../components/WishlistButton'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'

export function ListingPage() {
  const { id } = useParams()
  const { state, reload } = useListing(Number(id))

  if (state.status === 'loading') return <main className="page"><div className="skeleton" style={{ height: 420 }} /></main>
  if (state.status === 'error') {
    return (
      <main className="page">
        <StateMessage kind="error" title="We couldn't load this stay">
          <p>{state.message}</p>
          <Button variant="secondary" onClick={reload}>Try again</Button>
        </StateMessage>
      </main>
    )
  }
  if (state.status === 'notFound') {
    return (
      <main className="page">
        <StateMessage title="This stay doesn't exist"><Link to="/" className="btn btn--secondary">Back to all stays</Link></StateMessage>
      </main>
    )
  }
  return <ListingDetail listing={state.listing} reload={reload} />
}

function ListingDetail({ listing, reload }: { listing: ListingDto; reload: () => void }) {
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
          <h3>Cancellation policy: {listing.cancellationPolicy.name}</h3>
          <p className="muted">{listing.cancellationPolicy.description}</p>
          <hr className="divider" />
          <h3>Already booked</h3>
          {listing.bookedRanges.length ? (
            <ul style={{ margin: 0, paddingLeft: 'var(--space-5)' }}>
              {listing.bookedRanges.map((r) => <li key={r.from}>{formatDate(r.from)} to {formatDate(r.to)}</li>)}
            </ul>
          ) : <p className="muted">No bookings yet. Every date is open.</p>}
        </section>
        <BookingPanel listing={listing} reload={reload} />
      </div>
    </main>
  )
}

/** Reads a stay from the URL, so it survives a reload and the trip to the sign-in page and back. */
function useStayParams(maxGuests: number) {
  const [params, setParams] = useSearchParams()
  const date = (key: string) => {
    const value = params.get(key) ?? ''
    return isValidISODate(value) ? value : ''
  }
  const guests = Math.min(Math.max(Number(params.get('guests')) || 1, 1), Math.max(maxGuests, 1))
  const setStay = (next: { checkIn?: string; checkOut?: string; guests?: number }) => {
    const merged = new URLSearchParams(params)
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined) continue
      if (value === '' || (key === 'guests' && value === 1)) merged.delete(key)
      else merged.set(key, String(value))
    }
    setParams(merged, { replace: true })
  }
  return { checkIn: date('checkIn'), checkOut: date('checkOut'), guests, setStay }
}

function BookingPanel({ listing, reload }: { listing: ListingDto; reload: () => void }) {
  const { auth } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const today = todayISO()
  const { checkIn, checkOut, guests, setStay } = useStayParams(listing.maxGuests)
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [bookingError, setBookingError] = useState('')
  const calendarRef = useRef<HTMLDivElement>(null)
  const closeCalendar = useCallback(() => setCalendarOpen(false), [])
  useDismiss(calendarRef, calendarOpen, closeCalendar)

  // One Idempotency-Key per stay the guest tries to book: a double click or a retry after a timeout reuses it,
  // so the API returns the same booking instead of making a second one. A different stay gets a new key.
  const stayKey = `${listing.id}:${checkIn}:${checkOut}:${guests}`
  const idempotency = useRef({ stay: '', key: '' })
  if (idempotency.current.stay !== stayKey) idempotency.current = { stay: stayKey, key: crypto.randomUUID() }

  // The API sends every taken range (other guests' bookings, host blocks, and this guest's own trips).
  const blocked = listing.bookedRanges
  // The same rules the API applies, so most problems show before the guest presses Reserve.
  const result = checkStay(listing, { checkIn, checkOut, guests }, blocked, today)
  const datesPicked = checkIn !== '' && checkOut !== ''

  const reserve = async () => {
    if (!result.ok || listing.pricePerNight === null || submitting) return
    if (auth.status !== 'signedIn') {
      navigate(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`)
      return
    }
    setSubmitting(true)
    setBookingError('')
    try {
      const booking = await bookingsApi.create({ listingId: listing.id, checkIn, checkOut, guests }, idempotency.current.key)
      navigate('/trips', { state: { bookedId: booking.id } })
    } catch (error) {
      // The calendar on screen was out of date (someone booked meanwhile). Reload it: the dates then show as taken
      // and the panel explains why, with the guest's choice kept so they can adjust it.
      if (error instanceof ApiError && (error.code === 'DATES_UNAVAILABLE' || error.code === 'STAY_NOT_BOOKABLE')) reload()
      if (error instanceof ApiError && error.status === 401) {
        navigate(`/signin?next=${encodeURIComponent(location.pathname + location.search)}`)
        return
      }
      setBookingError(errorMessage(error))
      setSubmitting(false)
    }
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
          <GuestPicker variant="box" value={guests} min={1} max={listing.maxGuests} onChange={(n) => { setBookingError(''); setStay({ guests: n }) }} />
        </div>
        {calendarOpen && (
          <div className="popover calendar-popover" role="dialog" aria-label="Choose dates">
            <DateRangeCalendar
              checkIn={checkIn}
              checkOut={checkOut}
              blocked={blocked}
              today={today}
              onChange={(dates) => {
                setBookingError('')
                setStay(dates)
              }}
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Button variant="secondary" onClick={closeCalendar}>Close</Button>
            </div>
          </div>
        )}
      </div>

      <Button block disabled={!result.ok || submitting} onClick={() => void reserve()}>
        {submitting ? 'Booking…' : !result.ok ? 'Check availability' : auth.status === 'signedIn' ? 'Reserve' : 'Sign in to reserve'}
      </Button>
      {bookingError && result.ok && <p className="form-error" role="alert">{bookingError}</p>}

      {result.ok ? (
        <>
          <p className="fine-print">You won't be charged yet · {listing.cancellationPolicy.name} cancellation</p>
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
