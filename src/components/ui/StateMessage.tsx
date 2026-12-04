import type { ReactNode } from 'react'

interface StateMessageProps {
  kind?: 'empty' | 'error'
  title: string
  children?: ReactNode
}

/** One component for empty and error states, so they look the same everywhere. */
export function StateMessage({ kind = 'empty', title, children }: StateMessageProps) {
  return (
    <div className={`state ${kind === 'error' ? 'state--error' : ''}`} role={kind === 'error' ? 'alert' : 'status'}>
      <h2>{title}</h2>
      {children && <div style={{ marginTop: 'var(--space-3)' }}>{children}</div>}
    </div>
  )
}
