import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { loginBody, type SessionDto } from '@staynest/shared'
import { ApiError, errorMessage } from '../../api/client'
import { authApi } from '../../api/endpoints'
import { Button } from '../../components/ui/Button'
import { Field } from '../../components/ui/Field'
import { safeNext, zodFieldErrors, type FieldErrors } from '../../lib/forms'
import { useAuth } from '../../state/AuthContext'
import { CodeStep } from './CodeStep'

export function SignInPage() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const navigate = useNavigate()
  const location = useLocation()
  const { startSession } = useAuth()
  const [form, setForm] = useState({ email: (location.state as { email?: string } | null)?.email ?? '', password: '' })
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [unverified, setUnverified] = useState<{ email: string; password: string } | null>(null)
  const notice = (location.state as { notice?: string } | null)?.notice

  const signedIn = (session: SessionDto) => {
    startSession(session)
    navigate(next, { replace: true })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const parsed = loginBody.safeParse(form)
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error))
      return
    }
    setErrors({})
    setFormError('')
    setBusy(true)
    try {
      signedIn(await authApi.login(parsed.data))
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED') {
        // The password was right but the email was never confirmed: send a code and finish sign-up here.
        await authApi.resendCode(parsed.data.email).catch(() => undefined)
        setUnverified(parsed.data)
      } else {
        setFormError(errorMessage(err))
      }
      setBusy(false)
    }
  }

  if (unverified) {
    return (
      <main className="page auth">
        <CodeStep email={unverified.email} password={unverified.password} onVerified={signedIn} onBack={() => setUnverified(null)} />
      </main>
    )
  }

  const query = params.size ? `?${params}` : ''
  return (
    <main className="page auth">
      <form onSubmit={submit} noValidate>
        <h1>Sign in</h1>
        {notice && <p className="form-note" role="status">{notice}</p>}
        <Field label="Email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="email" error={errors.email} />
        <Field label="Password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" error={errors.password} />
        {formError && <p className="form-error" role="alert">{formError}</p>}
        <Button type="submit" block disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
        <p className="form-note"><Link to="/forgot-password" state={{ email: form.email }}>Forgot your password?</Link></p>
        <p className="form-note">New to StayNest? <Link to={`/signup${query}`}>Create an account</Link></p>
      </form>
    </main>
  )
}
