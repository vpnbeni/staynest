import { useCallback, useRef, useState } from 'react'
import { useDismiss } from '../hooks/useDismiss'
import { Stepper } from './ui/Stepper'

interface GuestPickerProps {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  variant?: 'segment' | 'box'
}

export function GuestPicker({ value, onChange, min = 0, max = 16, variant = 'segment' }: GuestPickerProps) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(ref, open, close)

  return (
    <div className="dropdown" ref={ref}>
      <button
        type="button"
        className={`dropdown__trigger dropdown__trigger--${variant} ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dropdown__label">{variant === 'box' ? 'Guests' : 'Who'}</span>
        <span className="dropdown__value">{value > 0 ? `${value} ${value === 1 ? 'guest' : 'guests'}` : 'Add guests'}</span>
      </button>
      {open && (
        <div className="popover dropdown__menu dropdown__menu--right" style={{ minWidth: 300 }}>
          <Stepper label="Guests" hint={max < 16 ? `This place allows up to ${max}` : 'Ages 2 and up'} value={value} min={min} max={max} onChange={onChange} />
        </div>
      )}
    </div>
  )
}
