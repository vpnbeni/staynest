import { useCallback, useRef, useState } from 'react'
import { useDismiss } from '../../hooks/useDismiss'

export interface DropdownOption<T extends string> {
  value: T
  label: string
}

interface DropdownProps<T extends string> {
  label: string
  value: T
  options: DropdownOption<T>[]
  onChange: (value: T) => void
  /** 'segment' sits inside the pill search bar; 'pill' stands alone. */
  variant?: 'segment' | 'pill'
}

export function Dropdown<T extends string>({ label, value, options, onChange, variant = 'pill' }: DropdownProps<T>) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(ref, open, close)
  const current = options.find((o) => o.value === value) ?? options[0]

  return (
    <div className="dropdown" ref={ref}>
      <button
        type="button"
        className={`dropdown__trigger dropdown__trigger--${variant} ${open ? 'is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dropdown__label">{label}</span>
        <span className="dropdown__value">{current.label}</span>
      </button>
      {open && (
        <ul className="popover dropdown__menu" role="listbox" aria-label={label}>
          {options.map((o) => (
            <li key={o.value} role="option" aria-selected={o.value === value}>
              <button
                type="button"
                className="dropdown__option"
                onClick={() => {
                  onChange(o.value)
                  close()
                }}
              >
                {o.label}
                {o.value === value && <span aria-hidden>✓</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
