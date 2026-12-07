import { useCallback, useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import type { BookingDto, WishlistDto } from '@staynest/shared'
import { ApiError, errorMessage } from '../api/client'
import { bookingsApi, wishlistApi } from '../api/endpoints'
import { formatPrice } from '../lib/booking'
import { formatDate, todayISO } from '../lib/dates'
import { describeRefund } from '../lib/refunds'
import { useWishlist } from '../state/WishlistContext'
import { ListingCard } from '../components/ListingCard'
import { StateMessage } from '../components/ui/StateMessage'
import { Button } from '../components/ui/Button'

type BookingsState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: BookingDto[]; nextCursor: string | null; loadingMore: boolean }

const STATUS_LABEL: Record<BookingDto['status'], string> = {
  pending_payment: 'Awaiting payment',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
  expired: 'Expired',
  completed: 'Completed',
}

/** Only signed-in guests reach this page (see RequireAuth in App). */
export function TripsPage() {
  const location = useLocation()
  const justBooked = (location.state as { bookedId?: string } | null)?.bookedId
  const [bookings, setBookings] = useState<BookingsState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [moreError, setMoreError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    bookingsApi
      .list(null, controller.signal)
      .then((page) => setBookings({ status: 'ready', items: page.items, nextCursor: page.nextCursor, loadingMore: false }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setBookings({ status: 'error', message: errorMessage(error) })
      })
    return () => controller.abort()
  }, [attempt])

  const loadMore = async () => {
    if (bookings.status !== 'ready' || !bookings.nextCursor || bookings.loadingMore) return
    setMoreError('')
    setBookings({ ...bookings, loadingMore: true })
    try {
      const page = await bookingsApi.list(bookings.nextCursor)
      setBookings((b) =>
        b.status === 'ready' ? { status: 'ready', items: [...b.items, ...page.items], nextCursor: page.nextCursor, loadingMore: false } : b,
      )
    } catch (error) {
      setMoreError(errorMessage(error))
      setBookings((b) => (b.status === 'ready' ? { ...b, loadingMore: false } : b))
    }
  }

  const replace = useCallback((updated: BookingDto) => {
    setBookings((b) => (b.status === 'ready' ? { ...b, items: b.items.map((x) => (x.id === updated.id ? updated : x)) } : b))
  }, [])

  const retry = () => {
    setBookings({ status: 'loading' })
    setAttempt((n) => n + 1)
  }

  return (
    <main className="page stack" style={{ gap: 'var(--space-6)' }}>
      <section className="stack">
        <h1>Trips</h1>
        {justBooked && bookings.status === 'ready' && bookings.items.some((b) => b.id === justBooked && b.status === 'confirmed') && (
          <p className="form-note" role="status">You're booked. We've emailed you the details.</p>
        )}
        {bookings.status === 'loading' ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : bookings.status === 'error' ? (
          <StateMessage kind="error" title="We couldn't load your trips">
            <p>{bookings.message}</p>
            <Button variant="secondary" onClick={retry}>Try again</Button>
          </StateMessage>
        ) : bookings.items.length === 0 ? (
          <StateMessage title="No trips booked yet">
            <Link to="/" className="btn btn--primary">Start exploring</Link>
          </StateMessage>
        ) : (
          <>
            {bookings.items.map((b) => <TripRow key={b.id} booking={b} onChange={replace} />)}
            {(bookings.nextCursor || moreError) && (
              <div className="stack" style={{ alignItems: 'flex-start' }}>
                {moreError && <p className="form-error" role="alert">{moreError}</p>}
                <Button variant="secondary" onClick={() => void loadMore()} disabled={bookings.loadingMore}>
                  {bookings.loadingMore ? 'Loading…' : 'Show older trips'}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <WishlistSection />
    </main>
  )
}

function TripRow({ booking: b, onChange }: { booking: BookingDto; onChange: (b: BookingDto) => void }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [settled, setSettled] = useState(false)
  const cancellable = !settled && (b.status === 'confirmed' || b.status === 'pending_payment') && b.checkOut > todayISO()

  const cancel = async () => {
    setBusy(true)
    setError('')
    try {
      onChange(await bookingsApi.cancel(b.id))
      setConfirming(false)
    } catch (err) {
      setError(errorMessage(err))
      // Cancelled in another tab, or the hold expired: this row is out of date, so stop offering to cancel.
      if (err instanceof ApiError && err.code === 'NOT_CANCELLABLE') {
        setConfirming(false)
        setSettled(true)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="panel stack" style={{ boxShadow: 'none', gap: 'var(--space-3)' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <div className="stack" style={{ gap: 'var(--space-1)' }}>
          <Link to={`/listings/${b.listingId}`}><h3>{b.listingTitle}</h3></Link>
          <span className="muted">
            {b.city} · {formatDate(b.checkIn)} to {formatDate(b.checkOut)} · {b.nights} {b.nights === 1 ? 'night' : 'nights'} · {b.guests}{' '}
            {b.guests === 1 ? 'guest' : 'guests'}
          </span>
          <span>
            <strong>{formatPrice(b.total)}</strong> <span className={`status-tag status-tag--${b.status}`}>{STATUS_LABEL[b.status]}</span>
          </span>
          {b.cancellation && (
            <span className="muted">
              Cancelled {formatDate(b.cancellation.cancelledAt.slice(0, 10))}
              {b.cancellation.refund > 0 ? ` · ${formatPrice(b.cancellation.refund)} refund (${b.cancellation.refundPercent}%)` : ' · no refund'}
            </span>
          )}
        </div>
        {cancellable && !confirming && <Button variant="ghost" onClick={() => setConfirming(true)}>Cancel</Button>}
      </div>
      {confirming && (
        <div className="stack" style={{ gap: 'var(--space-2)' }}>
          <p className="form-note"><strong>{b.cancellationPolicy.name} policy:</strong> {describeRefund(b)}</p>
          <div className="row" style={{ gap: 'var(--space-2)' }}>
            <Button variant="primary" onClick={() => void cancel()} disabled={busy}>{busy ? 'Cancelling…' : 'Cancel booking'}</Button>
            <Button variant="secondary" onClick={() => setConfirming(false)} disabled={busy}>Keep it</Button>
          </div>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </article>
  )
}

function WishlistSection() {
  const { version } = useWishlist()
  const [list, setList] = useState<WishlistDto | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    wishlistApi
      .list(controller.signal)
      .then((data) => {
        setList(data)
        setError('')
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(err))
      })
    return () => controller.abort()
  }, [version])

  return (
    <section className="stack">
      <h2>Wishlist</h2>
      {error ? (
        <p className="form-error" role="alert">{error}</p>
      ) : !list ? (
        <div className="skeleton" style={{ height: 80 }} />
      ) : list.items.length === 0 ? (
        <p className="muted">Tap ♡ on a stay to save it here.</p>
      ) : (
        <div className="grid">{list.items.map((item) => <ListingCard key={item.listingId} listing={item.listing} />)}</div>
      )}
    </section>
  )
}
