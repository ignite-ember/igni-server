import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'

import client from '../api/client'
import { formRefusalOf } from '../api/refusal'
import type { SignInResponse } from '../types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { PasswordInput, TextInput } from '../ui/inputs'

/** Email and password, posted to `/sign-in`. The button is never disabled: what is missing is said on submit. */
export function PasswordSignInForm({
  email,
  onEmailChange,
  onSignedIn,
  onRefused,
}: {
  email: string
  onEmailChange: (email: string) => void
  onSignedIn: (token: string, passwordChangeRequired: boolean) => void
  onRefused: (message: string) => void
}) {
  const [password, setPassword] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)

  const signIn = useMutation({
    mutationFn: () => client.post<SignInResponse>('/sign-in', { email, password }),
    onSuccess: (response) => onSignedIn(response.data.access_token, response.data.password_change_required === true),
    onError: (err) => onRefused(formRefusalOf(err, 'Invalid email or password')),
  })

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const missingEmail = email.trim() === '' ? 'Enter your email' : null
    const missingPassword = password.trim() === '' ? 'Enter your password' : null
    setEmailError(missingEmail)
    setPasswordError(missingPassword)
    if (!missingEmail && !missingPassword) signIn.mutate()
  }

  return (
    <form onSubmit={submit} noValidate className="form-stack">
      <Field label="Email address" error={emailError}>
        <TextInput
          type="email"
          value={email}
          autoComplete="username"
          autoFocus
          onChange={(e) => {
            onEmailChange(e.target.value)
            setEmailError(null)
          }}
        />
      </Field>
      <Field label="Password" error={passwordError} labelAction={<Link to="/reset-password">Forgot password?</Link>}>
        <PasswordInput
          value={password}
          autoComplete="current-password"
          onChange={(e) => {
            setPassword(e.target.value)
            setPasswordError(null)
          }}
        />
      </Field>
      <Button type="submit" variant="primary" block busy={signIn.isPending}>
        Sign in
      </Button>
    </form>
  )
}
