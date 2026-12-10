import { useState } from 'react'

import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { PasswordInput, TextInput } from '../ui/inputs'
import { PasswordRuleList } from './PasswordRuleList'
import { missingPasswordRules, PASSWORD_TOO_LONG, passwordTooLong } from './passwordRules'

/** The profile half of a sign-up, once the address is verified. */
export interface SignUpDetails {
  firstName: string
  lastName: string
  password: string
}

interface DetailsDraft extends SignUpDetails {
  confirmPassword: string
}

type Errors = Partial<Record<keyof DetailsDraft, string>>

const EMPTY_DRAFT: DetailsDraft = { firstName: '', lastName: '', password: '', confirmPassword: '' }

/**
 * Name and password, checked here before anything is sent: each problem is
 * said on its own field, and the password rules tick as they are met.
 */
export function SignUpDetailsForm({ pending, onSubmit }: { pending: boolean; onSubmit: (details: SignUpDetails) => void }) {
  const [draft, setDraft] = useState<DetailsDraft>(EMPTY_DRAFT)
  const [errors, setErrors] = useState<Errors>({})

  const field = (name: keyof DetailsDraft) => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      setDraft((d) => ({ ...d, [name]: e.target.value }))
      setErrors((x) => ({ ...x, [name]: undefined }))
    },
  })

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const missing = missingPasswordRules(draft.password)
    const next: Errors = {
      firstName: draft.firstName.trim() ? undefined : 'Enter your first name',
      lastName: draft.lastName.trim() ? undefined : 'Enter your last name',
      password: !draft.password
        ? 'Choose a password'
        : passwordTooLong(draft.password)
          ? PASSWORD_TOO_LONG
          : missing.length > 0
            ? `Still missing: ${missing.join(', ').toLowerCase()}`
            : undefined,
    }
    if (!next.password && draft.password !== draft.confirmPassword) next.confirmPassword = "The two passwords don't match"
    setErrors(next)
    if (Object.values(next).some(Boolean)) return
    onSubmit({ firstName: draft.firstName, lastName: draft.lastName, password: draft.password })
  }

  return (
    <form className="form-stack" noValidate onSubmit={handleSubmit}>
      <div className="form-row">
        <Field label="First name" error={errors.firstName}>
          <TextInput type="text" autoComplete="given-name" autoFocus {...field('firstName')} />
        </Field>
        <Field label="Last name" error={errors.lastName}>
          <TextInput type="text" autoComplete="family-name" {...field('lastName')} />
        </Field>
      </div>
      <Field label="Password" error={errors.password}>
        <PasswordInput autoComplete="new-password" {...field('password')} />
      </Field>
      <PasswordRuleList password={draft.password} />
      <Field label="Confirm password" error={errors.confirmPassword}>
        <PasswordInput autoComplete="new-password" {...field('confirmPassword')} />
      </Field>
      <Button type="submit" variant="primary" block busy={pending}>
        Create account
      </Button>
    </form>
  )
}
