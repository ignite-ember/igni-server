import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Banner, Button, FormControl, Spinner, Stack, TextInput } from '@primer/react'
import { useMutation } from '@tanstack/react-query'
import client from '../api/client'
import { formRefusalOf } from '../api/refusal'
import { AuthShell } from '../ui/AuthShell'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { SignInResponse } from '../types'
import { missingPasswordRules } from './passwordRules'
import { safeReturnTo } from './returnTo'
import { useAuth } from './useAuth'
import './LoginPage.css'

const SAME_AS_TEMPORARY = 'Choose a password different from the one you signed in with.'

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

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (chosen !== confirm) {
      setError('The two new passwords do not match.')
      return
    }
    if (chosen === current) {
      setError(SAME_AS_TEMPORARY)
      return
    }
    setError(null)
    change.mutate()
  }

  const ready = current !== '' && chosen !== '' && confirm !== '' && missing.length === 0

  return (
    <AuthShell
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
        {error && <Banner variant="critical" title={error} onDismiss={() => setError(null)} />}

        <form onSubmit={submit}>
          <Stack gap="normal">
            <FormControl>
              <FormControl.Label>Temporary password</FormControl.Label>
              <TextInput
                type="password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                block
                autoFocus
                autoComplete="current-password"
                aria-label="Temporary password"
                contrast
              />
            </FormControl>

            <FormControl>
              <FormControl.Label>New password</FormControl.Label>
              <TextInput
                type="password"
                value={chosen}
                onChange={(e) => setChosen(e.target.value)}
                block
                autoComplete="new-password"
                aria-label="New password"
                contrast
                validationStatus={missing.length > 0 ? 'error' : undefined}
              />
              {missing.length > 0 && (
                <FormControl.Validation variant="error">Missing: {missing.join(', ')}</FormControl.Validation>
              )}
            </FormControl>

            <FormControl>
              <FormControl.Label>Confirm new password</FormControl.Label>
              <TextInput
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                block
                autoComplete="new-password"
                aria-label="Confirm new password"
                contrast
              />
            </FormControl>

            <Button type="submit" variant="primary" block disabled={change.isPending || !ready}>
              {change.isPending ? <Spinner size="small" /> : 'Set password and continue'}
            </Button>
          </Stack>
        </form>
    </AuthShell>
  )
}
