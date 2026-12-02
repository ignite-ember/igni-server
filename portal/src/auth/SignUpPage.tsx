import { useState } from 'react'
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMutation } from '@tanstack/react-query'
import client from '../api/client'
import { formRefusalOf, refusalOf } from '../api/refusal'
import { useAuth } from './useAuth'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'
import { CodeStep } from './CodeStep'
import { OtherWaysIn } from './OtherWaysIn'
import { safeReturnTo } from './returnTo'
import { SignUpDetailsForm, type SignUpDetails } from './SignUpDetailsForm'
import { useAuthMethods } from './useAuthMethods'

type Step = 'email' | 'code' | 'details'

const STEP_NUMBER: Record<Step, number> = { email: 1, code: 2, details: 3 }

const SUBTITLES: Record<Step, string> = {
  email: "We'll email you a 6-digit code, then you'll choose a name and password. Joining your team? Use the invite link from your email instead.",
  code: 'Check your inbox for the 6-digit code.',
  details: 'Your name, and the password you will sign in with.',
}

const HEADINGS: Record<Step, string> = {
  email: 'Create your account',
  code: 'Enter verification code',
  details: 'Complete your profile',
}

export function SignUpPage() {
  useDocumentTitle('Sign Up', 'Create an account on this igni deployment.')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { login } = useAuth()

  const [step, setStep] = useState<Step>('email')
  const [email, setEmail] = useState(searchParams.get('email') || '')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [emailError, setEmailError] = useState<string | null>(null)

  // After signup we land users on /welcome (CLI install).
  // Callers that explicitly pass ?returnTo=... still win — e.g. igni
  // bouncing the user back to /cli-auth after creating an account mid-flow —
  // but only a same-origin path does; see returnTo.ts.
  const returnTo = safeReturnTo(searchParams.get('returnTo') || '/welcome')

  const sendCodeMutation = useMutation({
    mutationFn: () => client.post('/send-sign-up-code', { email }),
    onSuccess: () => {
      setError(null)
      setStep('code')
    },
    onError: (err: unknown) => {
      setError(refusalOf(err, 'Failed to send code'))
    },
  })

  const signUpMutation = useMutation({
    mutationFn: (details: SignUpDetails) =>
      client.post<{ access_token: string }>('/sign-up', {
        first_name: details.firstName,
        last_name: details.lastName,
        email,
        code,
        password: details.password,
      }),
    onSuccess: (response) => {
      login(response.data.access_token)
      navigate(returnTo, { replace: true })
    },
    onError: (err: unknown) => {
      setError(formRefusalOf(err, 'Failed to create account'))
    },
  })

  const handleSendCode = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim()) return setEmailError('Enter your email')
    sendCodeMutation.mutate()
  }

  const isLoading = sendCodeMutation.isPending || signUpMutation.isPending

  // The buttons the server offers, as on the sign-in page. This page
  // used to show Google whatever the server said, which on a deployment
  // without Google (every air-gapped one) was a button to an error.
  const { data: methods } = useAuthMethods()

  const footer =
    step === 'code' ? (
      <>
        Didn&apos;t receive a code?{' '}
        <button type="button" className="link-button" onClick={() => sendCodeMutation.mutate()} disabled={isLoading}>
          Resend
        </button>
        {' · '}
        <button
          type="button"
          className="link-button"
          onClick={() => {
            setStep('email')
            setCode('')
            setError(null)
          }}
        >
          Use a different email
        </button>
      </>
    ) : (
      <>
        Already have an account? <RouterLink to="/login">Sign in</RouterLink>
      </>
    )

  return (
    <AuthShell
      caption={`Step ${STEP_NUMBER[step]} of 3`}
      title={HEADINGS[step]}
      subtitle={step === 'code' ? `We sent a 6-digit code to ${email}.` : SUBTITLES[step]}
      footer={footer}
    >
      {error && <Banner title={error} onDismiss={() => setError(null)} />}

      {step === 'email' && (
        <>
          <form className="form-stack" noValidate onSubmit={handleSendCode}>
            <Field label="Email address" error={emailError}>
              <TextInput
                type="email"
                value={email}
                autoComplete="email"
                autoFocus
                onChange={(e) => {
                  setEmail(e.target.value)
                  setEmailError(null)
                }}
              />
            </Field>
            <Button type="submit" variant="primary" block busy={isLoading}>
              Send verification code
            </Button>
          </form>
          <OtherWaysIn methods={methods} returnTo={returnTo} />
        </>
      )}

      {step === 'code' && (
        <CodeStep
          label="Verification code"
          submitLabel="Verify"
          onCode={(value) => {
            setCode(value)
            setError(null)
            setStep('details')
          }}
        />
      )}

      {step === 'details' && <SignUpDetailsForm pending={signUpMutation.isPending} onSubmit={(details) => signUpMutation.mutate(details)} />}
    </AuthShell>
  )
}
