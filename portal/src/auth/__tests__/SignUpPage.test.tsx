/**
 * SignUpPage — 3-step flow: email → code → details.
 *
 *  - Step 1 sends a verification code via POST /send-sign-up-code.
 *  - Step 2 echoes the code back and gates step 3.
 *  - Step 3 collects name + password (5-rule validation) and POSTs /sign-up
 *    which returns an access_token; the page then calls login() and navigates.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { Routes, Route } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { PASSWORD_TOO_LONG } from '../passwordRules'
import { SignUpPage } from '../SignUpPage'

function WelcomeStub() {
  return <div data-testid="welcome">WELCOME</div>
}

function DashboardStub() {
  return <div data-testid="dashboard">DASHBOARD</div>
}

function renderSignup(initialRoute = '/signup') {
  return renderWithProviders(
    <Routes>
      <Route path="/signup" element={<SignUpPage />} />
      <Route path="/welcome" element={<WelcomeStub />} />
      <Route path="/dashboard" element={<DashboardStub />} />
    </Routes>,
    { route: initialRoute },
  )
}

describe('SignUpPage step 1 (email)', () => {
  test('renders heading + email field', async () => {
    renderSignup()
    expect(await screen.findByRole('heading', { name: /Create your account/i })).toBeInTheDocument()
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument()
    expect(screen.getByText(/Joining your team\? Use the invite link/)).toBeInTheDocument()
    expect(screen.getByLabelText(/Email address/i)).toBeInTheDocument()
  })

  test('Send verification code is never disabled: an empty email is said on submit and sends nothing', async () => {
    let sent = 0
    server.use(http.post('/v1/send-sign-up-code', () => { sent += 1; return HttpResponse.json({ ok: true }) }))
    renderSignup()
    const btn = await screen.findByRole('button', { name: /Send verification code/i })
    expect(btn).toBeEnabled()

    await userEvent.click(btn)
    expect(await screen.findByText('Enter your email')).toBeInTheDocument()
    expect(sent).toBe(0)
  })

  test('submitting email moves to code step', async () => {
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
    )

    renderSignup()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'alice@example.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))

    expect(await screen.findByRole('heading', { name: /Enter verification code/i })).toBeInTheDocument()
    expect(screen.getByText(/alice@example\.com/i)).toBeInTheDocument()
  })
})

describe('SignUpPage step 3 (password validation)', () => {
  async function advanceToDetails() {
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
    )
    renderSignup()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))
    await screen.findByRole('heading', { name: /Enter verification code/i })
    await userEvent.type(screen.getByLabelText(/Verification code/i), '123456')
    await screen.findByRole('heading', { name: /Complete your profile/i })
  }

  test('shows inline missing-rule errors for a weak password', async () => {
    await advanceToDetails()

    // Type a password that misses uppercase + digit + special
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'abcabcab')

    // The rules tick as they are met, under the field.
    const rules = screen.getByRole('list', { name: 'Password rules' })
    expect(within(rules).getByText(/At least 8 characters/).closest('li')).toHaveAttribute('data-met', 'true')
    expect(within(rules).getByText(/One lowercase letter/).closest('li')).toHaveAttribute('data-met', 'true')
    expect(within(rules).getByText(/One uppercase letter/).closest('li')).toHaveAttribute('data-met', 'false')
    expect(within(rules).getByText(/One digit/).closest('li')).toHaveAttribute('data-met', 'false')
    expect(within(rules).getByText(/One special character/).closest('li')).toHaveAttribute('data-met', 'false')

    // And submitting says what is still missing, on the field, sending nothing.
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))
    expect(await screen.findByText(/Still missing: one uppercase letter, one digit, one special character/)).toBeInTheDocument()
  })

  test('a password the server will not hash is refused before it is sent', async () => {
    let posts = 0
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', () => {
        posts += 1
        return HttpResponse.json({ access_token: 'tok-abc' })
      }),
    )
    await advanceToDetails()

    const tooLong = 'Aa1!' + 'x'.repeat(69)
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), tooLong)
    await userEvent.type(screen.getByLabelText(/Confirm password/i), tooLong)
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByText(PASSWORD_TOO_LONG)).toBeInTheDocument()
    expect(screen.queryByText(/Still missing/)).not.toBeInTheDocument()
    expect(posts).toBe(0)
  })

  test('a password of exactly 72 bytes is sent', async () => {
    let posts = 0
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', () => {
        posts += 1
        return HttpResponse.json({ access_token: 'tok-abc' })
      }),
    )
    await advanceToDetails()

    const atTheLimit = 'Aa1!' + 'x'.repeat(68)
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), atTheLimit)
    await userEvent.type(screen.getByLabelText(/Confirm password/i), atTheLimit)
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByTestId('welcome')).toBeInTheDocument()
    expect(posts).toBe(1)
  })

  test('happy path: valid form POSTs /sign-up and navigates to /welcome', async () => {
    let captured: Record<string, unknown> = {}
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', async ({ request }) => {
        captured = (await request.json()) as Record<string, unknown>
        return HttpResponse.json({ access_token: 'tok-abc' })
      }),
    )

    renderSignup()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'alice@example.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))
    await userEvent.type(await screen.findByLabelText(/Verification code/i), '123456')

    await screen.findByRole('heading', { name: /Complete your profile/i })
    await userEvent.type(screen.getByLabelText(/First name/i), 'Alice')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'Smith')
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Str0ng!Pass')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByTestId('welcome')).toBeInTheDocument()
    expect(captured.email).toBe('alice@example.com')
    expect(captured.first_name).toBe('Alice')
    expect(captured.code).toBe('123456')
    expect(localStorage.getItem('igni_token')).toBe('tok-abc')
  })

  test('a returnTo off this origin lands on the dashboard instead', async () => {
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', () => HttpResponse.json({ access_token: 'tok-abc' })),
    )

    renderSignup('/signup?returnTo=//evil.example.com')
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))
    await userEvent.type(await screen.findByLabelText(/Verification code/i), '123456')

    await screen.findByRole('heading', { name: /Complete your profile/i })
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Str0ng!Pass')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
  })

  test('joins the messages of a rejected form body', async () => {
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', () =>
        HttpResponse.json({ detail: [{ msg: 'First name too long' }, { msg: 'Last name too long' }] }, { status: 422 }),
      ),
    )

    renderSignup()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))
    await userEvent.type(await screen.findByLabelText(/Verification code/i), '123456')

    await screen.findByRole('heading', { name: /Complete your profile/i })
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Str0ng!Pass')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByText('First name too long. Last name too long')).toBeInTheDocument()
  })

  test('surfaces backend error from /sign-up', async () => {
    server.use(
      http.post('/v1/send-sign-up-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/sign-up', () =>
        HttpResponse.json({ detail: 'Invalid verification code' }, { status: 400 }),
      ),
    )

    renderSignup()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send verification code/i }))
    await userEvent.type(await screen.findByLabelText(/Verification code/i), '000000')

    await screen.findByRole('heading', { name: /Complete your profile/i })
    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Str0ng!Pass')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByText(/Invalid verification code/i)).toBeInTheDocument()
  })

  test('rejects mismatched password confirmation client-side', async () => {
    await advanceToDetails()

    await userEvent.type(screen.getByLabelText(/First name/i), 'A')
    await userEvent.type(screen.getByLabelText(/Last name/i), 'B')
    await userEvent.type(screen.getByLabelText(/^Password$/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Different1!')
    await userEvent.click(screen.getByRole('button', { name: /Create account/i }))

    expect(await screen.findByText("The two passwords don't match")).toBeInTheDocument()
  })
})

/**
 * B39. The page offers only what `/auth/methods` reports. It used to show
 * a Google button on every deployment, which on one without Google — the
 * chart's default, and every air-gapped install — led to an error.
 */
describe('SignUpPage other ways in', () => {
  test('shows no Google button when the server reports none', async () => {
    let asked = false
    server.use(
      http.get('/v1/auth/methods', () => {
        asked = true
        return HttpResponse.json({
          password: true,
          oauth_providers: [],
          sso: { enabled: false, label: 'SSO', start_url: '/v1/auth/oidc' },
        })
      }),
    )

    renderSignup()
    // Absence is asserted after the answer arrived, not before it was asked.
    await waitFor(() => expect(asked).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(screen.queryByRole('button', { name: 'Google' })).toBeNull()
    expect(screen.queryByText('Or continue with')).toBeNull()
  })

  test('shows the Google button when the server offers it', async () => {
    server.use(
      http.get('/v1/auth/methods', () =>
        HttpResponse.json({
          password: true,
          oauth_providers: ['google'],
          sso: { enabled: false, label: 'SSO', start_url: '/v1/auth/oidc' },
        }),
      ),
    )

    renderSignup()

    expect(await screen.findByRole('button', { name: 'Google' })).toBeInTheDocument()
  })
})
