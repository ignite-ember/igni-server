import { useState } from 'react'

import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { CodeInput } from '../ui/inputs'

/**
 * The six-digit code a step emailed, sent on the sixth digit or on the
 * button. Shared by sign-in, sign-up and password reset.
 */
export function CodeStep({
  label,
  busy = false,
  submitLabel,
  onCode,
}: {
  label: string
  busy?: boolean
  submitLabel: string
  onCode: (code: string) => void
}) {
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)

  const send = (value: string) => {
    if (value.length !== 6) return setError('Enter the 6-digit code from the email')
    setError(null)
    onCode(value)
  }

  return (
    <form
      className="form-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) send(code)
      }}
    >
      <Field label={label} error={error}>
        <CodeInput
          value={code}
          placeholder="000000"
          autoFocus
          onChange={(next) => {
            setCode(next)
            setError(null)
          }}
          onComplete={(full) => {
            if (!busy) send(full)
          }}
        />
      </Field>
      <Button type="submit" variant="primary" block busy={busy}>
        {submitLabel}
      </Button>
    </form>
  )
}
