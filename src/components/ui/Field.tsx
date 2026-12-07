import { useId, type InputHTMLAttributes } from 'react'

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string
  error?: string
  hint?: string
}

/** A labelled input with its error read out by screen readers. */
export function Field({ label, error, hint, ...input }: FieldProps) {
  const id = useId()
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return (
    <label className="field" htmlFor={id}>
      {label}
      <input id={id} className="input" aria-invalid={error ? true : undefined} aria-describedby={describedBy} {...input} />
      {error ? (
        <span id={`${id}-error`} className="field__error">{error}</span>
      ) : hint ? (
        <span id={`${id}-hint`} className="form-note" style={{ textTransform: 'none', fontWeight: 'normal' }}>{hint}</span>
      ) : null}
    </label>
  )
}
