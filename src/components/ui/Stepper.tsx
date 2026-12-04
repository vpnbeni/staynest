interface StepperProps {
  label: string
  hint?: string
  value: number
  min?: number
  max?: number
  onChange: (value: number) => void
}

/** The round − / + counter used for guests. */
export function Stepper({ label, hint, value, min = 0, max = Infinity, onChange }: StepperProps) {
  return (
    <div className="stepper">
      <div>
        <div className="stepper__label">{label}</div>
        {hint && <div className="stepper__hint">{hint}</div>}
      </div>
      <div className="row">
        <button type="button" className="stepper__btn" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <span className="stepper__value" aria-live="polite">{value}</span>
        <button type="button" className="stepper__btn" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)}>+</button>
      </div>
    </div>
  )
}
