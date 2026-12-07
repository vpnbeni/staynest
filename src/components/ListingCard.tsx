import { Link } from 'react-router-dom'
import type { Listing } from '../types'
import { formatPrice } from '../lib/booking'
import { ListingImage } from './ListingImage'
import { Rating } from './Rating'
import { WishlistButton } from './WishlistButton'

/** Takes a search result or wishlist entry: everything about a listing except its calendar. */
export function ListingCard({ listing }: { listing: Omit<Listing, 'bookedRanges'> }) {
  return (
    <article className="card">
      <div className="card__media">
        <Link to={`/listings/${listing.id}`}>
          <ListingImage src={listing.images[0]} alt={listing.title} />
        </Link>
        {listing.host.superhost && <span className="badge">Superhost</span>}
        <WishlistButton listingId={listing.id} floating />
      </div>
      <Link to={`/listings/${listing.id}`} className="stack" style={{ gap: 'var(--space-1)' }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="card__title">{listing.type} in {listing.city}</span>
          <Rating rating={listing.rating} />
        </div>
        <span className="card__meta">{listing.title}</span>
        <span className="card__meta">Up to {listing.maxGuests} guests</span>
        <span className="card__price">
          {listing.pricePerNight === null ? <span className="muted">Price not available</span> : <><strong>{formatPrice(listing.pricePerNight)}</strong> night</>}
        </span>
      </Link>
    </article>
  )
}
