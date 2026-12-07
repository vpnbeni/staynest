import { useWishlist } from '../state/WishlistContext'

export function WishlistButton({ listingId, floating = false }: { listingId: number; floating?: boolean }) {
  const { ids, toggle } = useWishlist()
  const saved = ids.has(listingId)
  return (
    <button
      type="button"
      className={floating ? 'heart heart--floating' : 'heart'}
      aria-pressed={saved}
      aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
      onClick={() => toggle(listingId)}
    >
      {saved ? '♥' : '♡'}
      {!floating && <span>{saved ? ' Saved' : ' Save'}</span>}
    </button>
  )
}
