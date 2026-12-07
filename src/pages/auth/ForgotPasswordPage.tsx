import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { forgotPasswordBody, OTP_LENGTH, PASSWORD_MIN, resetPasswordBody } from '@staynest/shared'
import { errorMessage } from '../../api/client'
import { authApi } from '../../api/endpoints'
import { Button } from '../../components/ui/Button'
import { Field } from '../../components/ui/Field'
import { apiFieldErrors, zodFieldErrors, type FieldErrors } from '../../lib/forms'

export function ForgotPasswordPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const [email, setEmail] = useState((location.state as { email?: string } | null)?.email ?? '')
  const [sent, setSent] = useState(false)
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (work: () => Promise<void>) => {
    setFormError('')
    setBusy(true)
    try {
      await work()
    } catch (err) {
      setErrors(apiFieldErrors(err))
      setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const requestCode = (event: FormEvent) => {
    event.preventDefault()
    const parsed = forgotPasswordBody.safeParse({ email })
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error))
    setErrors({})
    void run(async () => {
      await authApi.forgotPassword(parsed.data.email)
      setEmail(parsed.data.email)
      setSent(true)
    })
  }

  const reset = (event: FormEvent) => {
    event.preventDefault()
    const parsed = resetPasswordBody.safeParse({ email, code, newPassword })
    if (!parsed.success) return setErrors(zodFieldErrors(parsed.error))
    setErrors({})
    void run(async () => {
      await authApi.resetPassword(parsed.data)
      navigate('/signin', { replace: true, state: { email, notice: 'Password changed. Sign in with the new one.' } })
    })
  }

  return (
    <main className="page auth">
      {!sent ? (
        <form onSubmit={requestCode} noValidate>
          <h1>Reset your password</h1>
          <p className="form-note">We'll email you a code to set a new one.</p>
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" error={errors.email} />
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <Button type="submit" block disabled={busy}>{busy ? 'Sending…' : 'Send code'}</Button>
          <p className="form-note"><Link to="/signin">Back to sign in</Link></p>
        </form>
      ) : (
        <form onSubmit={reset} noValidate>
          <h1>Set a new password</h1>
          <p className="form-note">If <strong>{email}</strong> has an account, a {OTP_LENGTH}-digit code is on its way.</p>
          <Field
            label="Code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, OTP_LENGTH))}
            inputMode="numeric"
            autoComplete="one-time-code"
            error={errors.code}
          />
          <Field
            label="New password"
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            autoComplete="new-password"
            error={errors.newPassword}
            hint={`At least ${PASSWORD_MIN} characters. You'll be signed out everywhere else.`}
          />
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <Button type="submit" block disabled={busy}>{busy ? 'Saving…' : 'Change password'}</Button>
          <p className="form-note">
            <button type="button" className="link-button" onClick={() => { setSent(false); setCode('') }}>Use a different email</button>
          </p>
        </form>
      )}
    </main>
  )
}
