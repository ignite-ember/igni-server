import { useCallback, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { useAuth } from './useAuth'
import { safeReturnTo } from './returnTo'
import { choosePasswordPath } from './passwordChange'
import { OtherWaysIn } from './OtherWaysIn'
import { useAuthMethods } from './useAuthMethods'
import { useSignInCodeExchange } from './useSignInCodeExchange'
import { PasswordSignInForm } from './PasswordSignInForm'
import { SignInCodeRequestForm } from './SignInCodeRequestForm'
import { SignInCodeVerifyForm } from './SignInCodeVerifyForm'

/**
 * Which form the card shows. One value rather than a method and a step,
 * which between them could name a combination no screen draws.
 */
type View = 'password' | 'request-code' | 'verify-code'

export function LoginPage() {
  useDocumentTitle('Sign In', 'Sign in to igni with email, password, Google or single sign-on.')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { login } = useAuth()

  const [view, setView] = useState<View>('password')
  const [email, setEmail] = useState('')

  // Where to go after login — /cli-auth?port=... for CLI flow, /dashboard
  // for the portal. Filtered: this value survives a round trip through
  // an identity provider and is then handed to `navigate()`, so
  // `?returnTo=//evil.example.com` would be an open redirect off the
  // back of a real sign-in. See returnTo.ts for what the router already
  // refuses and why this does not rely on that.
  const returnTo = safeReturnTo(searchParams.get('returnTo'))

  // An admin-issued password is replaced first, then the person carries on to `returnTo`.
  const signedIn = useCallback(
    (token: string, passwordChangeRequired = false) => {
      login(token)
      navigate(passwordChangeRequired ? choosePasswordPath(returnTo) : returnTo, { replace: true })
    },
    [login, navigate, returnTo],
  )

  // A one-time code in the query string means a provider just sent the
  // browser back here.
  const exchangeError = useSignInCodeExchange(searchParams.get('code') || null, signedIn)

  // Which methods this deployment offers. Without this the page showed
  // hardcoded providers whether or not the server accepted them,
  // and never showed SSO at all.
  const { data: methods } = useAuthMethods()

  // Two kinds of error with one banner. What the forms produce is state;
  // what the code exchange or an OAuth/SSO redirect hands back is derived
  // during render, because copying it into state with an effect is the
  // cascading render React warns about. Dismissing the banner clears the
  // first and hides the second; so does moving to another form or sending
  // a code, or a stale message would follow the user onto a screen it is
  // not about. What is hidden is the message on screen at the time, so an
  // exchange that fails later still gets its say.
  const [formError, setFormError] = useState<string | null>(null)
  const [hiddenArrival, setHiddenArrival] = useState<string | null>(null)
  const arrival = exchangeError ?? searchParams.get('error')
  const arrivalError = arrival === hiddenArrival ? null : arrival
  const error = formError ?? arrivalError

  const clearErrors = () => {
    setFormError(null)
    setHiddenArrival(arrival)
  }

  const sendCode = useMutation({
    mutationFn: () => client.post('/send-sign-in-code', { email }),
    onSuccess: () => {
      clearErrors()
      setView('verify-code')
    },
    onError: (err) => setFormError(refusalOf(err, 'Failed to send code')),
  })

  const show = (next: View) => {
    setView(next)
    clearErrors()
  }

  return (
    <AuthShell
      testId="login"
      title={view === 'verify-code' ? 'Enter verification code' : 'Sign in to igni'}
      subtitle={view === 'verify-code' ? `We sent a 6-digit code to ${email}.` : undefined}
      footer={
        view === 'verify-code' ? (
          <>
            Didn&apos;t receive a code?{' '}
            <button type="button" className="link-button" onClick={() => sendCode.mutate()} disabled={sendCode.isPending}>
              Resend
            </button>
            {' · '}
            <button type="button" className="link-button" onClick={() => show('request-code')}>
              Use a different email
            </button>
          </>
        ) : (
          <>
            New to igni? <Link to="/signup">Create an account</Link>
          </>
        )
      }
    >
      {error && <Banner title={error} onDismiss={clearErrors} />}

      {view === 'verify-code' && (
        <SignInCodeVerifyForm email={email} resending={sendCode.isPending} onSignedIn={signedIn} onRefused={setFormError} />
      )}

      {view === 'password' && (
        <>
          <PasswordSignInForm email={email} onEmailChange={setEmail} onSignedIn={signedIn} onRefused={setFormError} />
          <div className="auth-divider">or</div>
          <Button block aria-label="Sign in with email code instead" onClick={() => show('request-code')}>
            Email me a sign-in code
          </Button>
          <OtherWaysIn methods={methods} returnTo={returnTo} />
        </>
      )}

      {view === 'request-code' && (
        <>
          <SignInCodeRequestForm email={email} onEmailChange={setEmail} onRequest={() => sendCode.mutate()} sending={sendCode.isPending} />
          <div className="auth-divider">or</div>
          <Button block onClick={() => show('password')}>
            Sign in with password instead
          </Button>
          <OtherWaysIn methods={methods} returnTo={returnTo} />
        </>
      )}
    </AuthShell>
  )
}
