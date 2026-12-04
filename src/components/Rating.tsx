export function Rating({ rating, reviewCount }: { rating: number | null; reviewCount?: number }) {
  if (rating === null) return <span className="card__meta">New</span>
  return (
    <span style={{ fontSize: 'var(--font-size-sm)' }}>
      ★ {rating.toFixed(2)}
      {reviewCount !== undefined && reviewCount > 0 && <span className="muted"> · {reviewCount} reviews</span>}
    </span>
  )
}
