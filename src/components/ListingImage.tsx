import { useState } from 'react'

/** Shows the first photo, or a neutral placeholder when there is none or it fails to load. */
export function ListingImage({ src, alt }: { src?: string; alt: string }) {
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="muted" style={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center', fontSize: 'var(--font-size-sm)' }}>
        No photo
      </div>
    )
  }
  return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
}
