import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import client from '../api/client'
import { formRefusalOf } from '../api/refusal'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { PasswordInput } from '../ui/inputs'
import { PasswordRuleList } from './PasswordRuleList'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { SignInResponse } from '../types'
import { missingPasswordRules, PASSWORD_TOO_LONG, passwordTooLong } from './passwordRules'
import { safeReturnTo } from './returnTo'
import { useAuth } from './useAuth'

const SAME_AS_TEMPORARY = 'Choose a password different from the temporary one.'

/**
 * Where an account holding an admin-issued password chooses its own.
 *
 * Every other route refuses until this succeeds. The answer is a fresh
 * session (the old one ends with the temporary password), stored before
 * carrying on to `returnTo` — the desktop app's `/cli-auth` among them.
 */
export function ChoosePasswordPage() {
  useDocumentTitle('Choose your password')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { login, logout } = useAuth()
  const returnTo = safeReturnTo(searchParams.get('returnTo'))

  const [current, setCurrent] = useState('')
  const [chosen, setChosen] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<{ current?: string; chosen?: string; confirm?: string }>({})

  const missing = missingPasswordRules(chosen)

  const change = useMutation({
    mutationFn: () =>
      client
        .post<SignInResponse>('/change-password', { current_password: current, new_password: chosen })
        .then((r) => r.data),
    onSuccess: (session) => {
      login(session.access_token)
      navigate(returnTo, { replace: true })
    },
    onError: (err) => setError(formRefusalOf(err, 'Could not change your password. Try again.')),
  })

  // The button is never disabled: each problem is said on its own field.
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      current: current ? undefined : 'Enter the temporary password your admin gave you',
      chosen: !chosen
        ? 'Choose a new password'
        : passwordTooLong(chosen)
          ? PASSWORD_TOO_LONG
          : missing.length > 0
            ? `Still missing: ${missing.join(', ').toLowerCase()}`
            : chosen === current
              ? SAME_AS_TEMPORARY
              : undefined,
      confirm: undefined as string | undefined,
    }
    if (!next.chosen && chosen !== confirm) next.confirm = "The two new passwords don't match"
    setFieldErrors(next)
    if (next.current || next.chosen || next.confirm) return
    setError(null)
    change.mutate()
  }

  return (
    <AuthShell
      testId="choose-password"
      title="Choose your password"
      subtitle="Your admin gave you a temporary password. Choose your own to continue."
      footer={
        <>
          Not you?{' '}
          <button type="button" className="link-button" onClick={logout}>
            Sign out
          </button>
        </>
      }
    >
      {error && <Banner title={error} onDismiss={() => setError(null)} />}

      <form className="form-stack" noValidate onSubmit={submit}>
        <Field label="Temporary password" error={fieldErrors.current}>
          <PasswordInput value={current} onChange={(e) => setCurrent(e.target.value)} autoFocus autoComplete="current-password" />
        </Field>
        <Field label="New password" error={fieldErrors.chosen}>
          <PasswordInput value={chosen} onChange={(e) => setChosen(e.target.value)} autoComplete="new-password" />
        </Field>
        <PasswordRuleList password={chosen} />
        <Field label="Confirm new password" error={fieldErrors.confirm}>
          <PasswordInput value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />
        </Field>
        <Button type="submit" variant="primary" block busy={change.isPending}>
          Set password and continue
        </Button>
      </form>
    </AuthShell>
  )
}
