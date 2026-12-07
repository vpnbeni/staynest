import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { PASSWORD_MIN, registerBody, type SessionDto } from '@staynest/shared'
import { errorMessage } from '../../api/client'
import { authApi } from '../../api/endpoints'
import { Button } from '../../components/ui/Button'
import { Field } from '../../components/ui/Field'
import { apiFieldErrors, safeNext, zodFieldErrors, type FieldErrors } from '../../lib/forms'
import { useAuth } from '../../state/AuthContext'
import { CodeStep } from './CodeStep'

export function SignUpPage() {
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const navigate = useNavigate()
  const { startSession } = useAuth()
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [errors, setErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<{ email: string; password: string } | null>(null)

  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [key]: e.target.value }))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const parsed = registerBody.safeParse(form)
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error))
      return
    }
    setErrors({})
    setFormError('')
    setBusy(true)
    try {
      await authApi.register(parsed.data)
      // When the API skips email verification (AUTH_SKIP_EMAIL_VERIFICATION) the account is already confirmed, so
      // sign straight in. Otherwise sign-in is refused and the user enters the emailed code as before.
      try {
        verified(await authApi.login({ email: parsed.data.email, password: parsed.data.password }))
        return
      } catch {
        setSentTo({ email: parsed.data.email, password: parsed.data.password })
      }
    } catch (err) {
      setErrors(apiFieldErrors(err))
      setFormError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  const verified = (session: SessionDto) => {
    startSession(session)
    navigate(next, { replace: true })
  }

  return (
    <main className="page auth">
      {sentTo ? (
        <CodeStep email={sentTo.email} password={sentTo.password} onVerified={verified} onBack={() => setSentTo(null)} />
      ) : (
        <form onSubmit={submit} noValidate>
          <h1>Create your account</h1>
          <Field label="Name" value={form.name} onChange={set('name')} autoComplete="name" error={errors.name} />
          <Field label="Email" type="email" value={form.email} onChange={set('email')} autoComplete="email" error={errors.email} />
          <Field
            label="Password"
            type="password"
            value={form.password}
            onChange={set('password')}
            autoComplete="new-password"
            error={errors.password}
            hint={`At least ${PASSWORD_MIN} characters.`}
          />
          {formError && <p className="form-error" role="alert">{formError}</p>}
          <Button type="submit" block disabled={busy}>{busy ? 'Creating account…' : 'Continue'}</Button>
          <p className="form-note">We'll email you a code to confirm the address.</p>
          <p className="form-note">Already have an account? <Link to={`/signin${params.size ? `?${params}` : ''}`}>Sign in</Link></p>
        </form>
      )}
    </main>
  )
}
