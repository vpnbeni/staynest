import { useEffect, useState, type FormEvent } from 'react'
import { OTP_LENGTH, otpCode, type SessionDto } from '@staynest/shared'
import { errorMessage } from '../../api/client'
import { authApi } from '../../api/endpoints'
import { Button } from '../../components/ui/Button'
import { Field } from '../../components/ui/Field'

/** The API allows one new code a minute. */
const RESEND_COOLDOWN_SECONDS = 60

/**
 * Second step of sign-up (and of signing in to an account that was never confirmed): enter the emailed code.
 * The password typed in the first step goes along, because the API only confirms the person who signed up last.
 */
export function CodeStep({ email, password, onVerified, onBack, codeJustSent = true }: {
  email: string
  password: string
  onVerified: (session: SessionDto) => void
  onBack: () => void
  codeJustSent?: boolean
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(codeJustSent ? `If ${email} can receive a code, it is on its way.` : '')
  const [busy, setBusy] = useState(false)
  const [cooldown, setCooldown] = useState(codeJustSent ? RESEND_COOLDOWN_SECONDS : 0)

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000)
    return () => clearTimeout(timer)
  }, [cooldown])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const parsed = otpCode.safeParse(code)
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter the code')
      return
    }
    setBusy(true)
    setError('')
    try {
      onVerified(await authApi.verifyEmail({ email, code: parsed.data, password }))
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
    }
  }

  const resend = async () => {
    setError('')
    setCooldown(RESEND_COOLDOWN_SECONDS)
    try {
      setNotice((await authApi.resendCode(email)).message)
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <form onSubmit={submit} noValidate>
      <h1>Check your email</h1>
      <p className="form-note">Enter the {OTP_LENGTH}-digit code we sent to <strong>{email}</strong>. It works for 10 minutes.</p>
      <Field
        label="Code"
        value={code}
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH))}
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        error={error}
      />
      <Button type="submit" block disabled={busy}>{busy ? 'Checking…' : 'Confirm email'}</Button>
      {notice && <p className="form-note" role="status">{notice}</p>}
      <p className="form-note">
        No email?{' '}
        <button type="button" className="link-button" onClick={resend} disabled={cooldown > 0}>
          {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
        </button>
        {' · '}
        <button type="button" className="link-button" onClick={onBack}>Use a different email</button>
      </p>
    </form>
  )
}
