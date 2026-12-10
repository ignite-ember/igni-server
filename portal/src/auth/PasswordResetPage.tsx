import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'

import client from '../api/client'
import { formRefusalOf, refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { PasswordInput, TextInput } from '../ui/inputs'
import { CodeStep } from './CodeStep'
import { PasswordRuleList } from './PasswordRuleList'
import { missingPasswordRules, PASSWORD_TOO_LONG, passwordTooLong } from './passwordRules'

type Step = 'email' | 'code' | 'password'

const HEADINGS: Record<Step, string> = {
  email: 'Reset your password',
  code: 'Enter reset code',
  password: 'Set new password',
}

/** Forgot password: an email, the six-digit code sent to it, then a new password. */
export function PasswordResetPage() {
  useDocumentTitle('Reset Password', 'Reset your igni account password.')
  const navigate = useNavigate()

  const [step, setStep] = useState<Step>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const sendResetCode = useMutation({
    mutationFn: () => client.post('/send-reset-password-code', { email }),
    onSuccess: () => {
      setError(null)
      setStep('code')
    },
    onError: (err: unknown) => setError(refusalOf(err, 'Failed to send reset code')),
  })

  const resetPassword = useMutation({
    mutationFn: () => client.post('/reset-password', { email, code, new_password: newPassword }),
    onSuccess: (response) => {
      setError(null)
      setSuccess(response.data.message || 'Password reset successfully')
      setTimeout(() => navigate('/login', { replace: true }), 2000)
    },
    onError: (err: unknown) => setError(formRefusalOf(err, 'Failed to reset password')),
  })

  const handleSendCode = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return setEmailError('Enter your email')
    sendResetCode.mutate()
  }

  const handleResetPassword = (e: React.FormEvent) => {
    e.preventDefault()
    const missing = missingPasswordRules(newPassword)
    const tooWeak = !newPassword
      ? 'Choose a new password'
      : passwordTooLong(newPassword)
        ? PASSWORD_TOO_LONG
        : missing.length > 0
          ? `Still missing: ${missing.join(', ').toLowerCase()}`
          : null
    const mismatch = newPassword !== confirmPassword ? "The two passwords don't match" : null
    setPasswordError(tooWeak)
    setConfirmError(tooWeak ? null : mismatch)
    if (tooWeak || mismatch) return
    resetPassword.mutate()
  }

  const subtitle =
    step === 'email'
      ? "Enter your account's email and we'll send you a 6-digit code."
      : step === 'code'
        ? `We sent a 6-digit code to ${email}.`
        : success
          ? 'You can sign in with it now.'
          : 'Choose the password you will sign in with.'

  return (
    <AuthShell
      title={success ? 'Password changed' : HEADINGS[step]}
      subtitle={subtitle}
      footer={
        step === 'code' ? (
          <>
            Didn&apos;t receive a code?{' '}
            <button type="button" className="link-button" onClick={() => sendResetCode.mutate()} disabled={sendResetCode.isPending}>
              Resend
            </button>
          </>
        ) : (
          <>
            Remember your password? <Link to="/login">Sign in</Link>
          </>
        )
      }
    >
      {error && <Banner title={error} onDismiss={() => setError(null)} />}

      {step === 'email' && (
        <form className="form-stack" noValidate onSubmit={handleSendCode}>
          <Field label="Email address" error={emailError}>
            <TextInput
              type="email"
              value={email}
              autoComplete="username"
              autoFocus
              onChange={(e) => {
                setEmail(e.target.value)
                setEmailError(null)
              }}
            />
          </Field>
          <Button type="submit" variant="primary" block busy={sendResetCode.isPending}>
            Send reset code
          </Button>
        </form>
      )}

      {step === 'code' && (
        <CodeStep
          label="Reset code"
          submitLabel="Continue"
          onCode={(value) => {
            setCode(value)
            setError(null)
            setStep('password')
          }}
        />
      )}

      {step === 'password' && !success && (
        <form className="form-stack" noValidate onSubmit={handleResetPassword}>
          <Field label="New password" error={passwordError}>
            <PasswordInput
              value={newPassword}
              autoComplete="new-password"
              autoFocus
              onChange={(e) => {
                setNewPassword(e.target.value)
                setPasswordError(null)
              }}
            />
          </Field>
          <PasswordRuleList password={newPassword} />
          <Field label="Confirm password" error={confirmError}>
            <PasswordInput
              value={confirmPassword}
              autoComplete="new-password"
              onChange={(e) => {
                setConfirmPassword(e.target.value)
                setConfirmError(null)
              }}
            />
          </Field>
          <Button type="submit" variant="primary" block busy={resetPassword.isPending}>
            Reset password
          </Button>
        </form>
      )}

      {success && (
        <>
          <p role="status" className="small" style={{ margin: 0, display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Icon name="check" /> {success}
          </p>
          <Link className="button button--primary button--md button--block" to="/login">
            Back to sign in
          </Link>
        </>
      )}
    </AuthShell>
  )
}
