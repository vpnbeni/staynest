import { useTrips } from '../state/TripsContext'

export function WishlistButton({ listingId, floating = false }: { listingId: number; floating?: boolean }) {
  const { wishlist, dispatch } = useTrips()
  const saved = wishlist.includes(listingId)
  return (
    <button
      type="button"
      className={floating ? 'heart heart--floating' : 'heart'}
      aria-pressed={saved}
      aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
      onClick={() => dispatch({ type: 'toggleWishlist', listingId })}
    >
      {saved ? '♥' : '♡'}
      {!floating && <span>{saved ? ' Saved' : ' Save'}</span>}
    </button>
  )
}
