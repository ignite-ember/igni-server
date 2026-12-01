import { useState } from 'react'
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router-dom'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import {
  Banner,
  Button,
  FormControl,
  Spinner,
  Stack,
  Text,
  TextInput,
} from '@primer/react'
import { useMutation } from '@tanstack/react-query'
import client from '../api/client'
import { formRefusalOf, refusalOf } from '../api/refusal'
import { useAuth } from './useAuth'
import { AuthShell } from '../ui/AuthShell'
import { OtherWaysIn } from './OtherWaysIn'
import { safeReturnTo } from './returnTo'
import { SignUpDetailsForm, type SignUpDetails } from './SignUpDetailsForm'
import { useAuthMethods } from './useAuthMethods'
import './LoginPage.css'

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
    if (!email.trim()) return
    sendCodeMutation.mutate()
  }

  const handleVerifyCode = (e: React.FormEvent) => {
    e.preventDefault()
    if (!code.trim()) return
    setError(null)
    setStep('details')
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
      subtitle={SUBTITLES[step]}
      footer={footer}
    >
        {error && (
          <Banner
            variant="critical"
            title={error}
            onDismiss={() => setError(null)}
          />
        )}

        {step === 'email' && (
          <Stack gap="normal">
            {/* Email */}
            <form onSubmit={handleSendCode}>
              <Stack gap="normal">
                <FormControl>
                  <FormControl.Label>Email address</FormControl.Label>
                  <TextInput
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    block
                    autoFocus
                    aria-label="Email address"
                    contrast
                  />
                </FormControl>

                <Button
                  type="submit"
                  variant="primary"
                  block
                  disabled={isLoading || !email.trim()}
                >
                  {isLoading ? <Spinner size="small" /> : 'Send verification code'}
                </Button>
              </Stack>
            </form>

            <OtherWaysIn methods={methods} returnTo={returnTo} />
          </Stack>
        )}

        {step === 'code' && (
          <form onSubmit={handleVerifyCode}>
            <Stack gap="normal">
              <Text as="p" size="medium" className="login-hint">
                We sent a verification code to{' '}
                <Text weight="semibold">{email}</Text>.
              </Text>

              <FormControl>
                <FormControl.Label>Verification code</FormControl.Label>
                <TextInput
                  type="text"
                  placeholder="XXXXXX"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  block
                  autoFocus
                  autoComplete="one-time-code"
                  aria-label="Verification code"
                  contrast
                  className="login-code-input"
                />
              </FormControl>

              <Button
                type="submit"
                variant="primary"
                block
                disabled={!code.trim()}
              >
                Verify
              </Button>
            </Stack>
          </form>
        )}

        {step === 'details' && (
          <SignUpDetailsForm
            pending={signUpMutation.isPending}
            onSubmit={(details) => signUpMutation.mutate(details)}
            onInvalid={setError}
          />
        )}
    </AuthShell>
  )
}
