import { useState } from 'react'

import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'

/**
 * The email half of signing in with a one-time code. The request itself
 * belongs to the page, because the verify step's "Resend" sends it too.
 * The button is never disabled: what is missing is said on submit.
 */
export function SignInCodeRequestForm({
  email,
  onEmailChange,
  onRequest,
  sending,
}: {
  email: string
  onEmailChange: (email: string) => void
  onRequest: () => void
  sending: boolean
}) {
  const [error, setError] = useState<string | null>(null)

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (email.trim() === '') return setError('Enter your email')
    onRequest()
  }

  return (
    <form onSubmit={submit} noValidate className="form-stack">
      <Field label="Email address" error={error}>
        <TextInput
          type="email"
          value={email}
          autoComplete="username"
          autoFocus
          onChange={(e) => {
            onEmailChange(e.target.value)
            setError(null)
          }}
        />
      </Field>
      <Button type="submit" variant="primary" block busy={sending}>
        Send sign-in code
      </Button>
    </form>
  )
}
