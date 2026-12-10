/**
 * LoginPage — covers the password sign-in happy path, the code-fallback
 * UI toggle, and error surfacing for invalid credentials.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { Routes, Route, useLocation } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { PASSWORD_TOO_LONG } from '../passwordRules'
import { LoginPage } from '../LoginPage'

function ChoosePasswordStub() {
  const location = useLocation()
  return <div data-testid="choose-password">{location.search}</div>
}

function DashboardStub() {
  return <div data-testid="dashboard">DASHBOARD</div>
}

function renderLogin(route = '/login') {
  return renderWithProviders(
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/dashboard" element={<DashboardStub />} />
    </Routes>,
    { route },
  )
}

describe('LoginPage', () => {
  test('renders heading + email + password fields', async () => {
    renderLogin()
    expect(await screen.findByRole('heading', { name: /Sign in to igni/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/Email address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Password/i)).toBeInTheDocument()
  })

  test('Sign in is never disabled; what is missing is said on submit, and nothing is sent', async () => {
    let posts = 0
    server.use(
      http.post('/v1/sign-in', () => {
        posts += 1
        return HttpResponse.json({ access_token: 't' })
      }),
    )
    renderLogin()
    const btn = await screen.findByRole('button', { name: /^Sign in$/i })
    expect(btn).toBeEnabled()

    await userEvent.click(btn)
    expect(await screen.findByText('Enter your email')).toBeInTheDocument()
    expect(screen.getByText('Enter your password')).toBeInTheDocument()

    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    expect(screen.queryByText('Enter your email')).not.toBeInTheDocument()
    await userEvent.click(btn)
    expect(screen.queryByText('Enter your email')).not.toBeInTheDocument()
    expect(screen.getByText('Enter your password')).toBeInTheDocument()
    expect(posts).toBe(0)
  })

  test('Forgot password sits in the password label row; Create an account in the footer', async () => {
    renderLogin()
    expect(await screen.findByRole('link', { name: /Forgot password/i })).toHaveAttribute('href', '/reset-password')
    expect(screen.getByRole('link', { name: /Create an account/i })).toHaveAttribute('href', '/signup')
    expect(screen.getByText(/New to igni\?/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Email me a sign-in code' })).toBeInTheDocument()
  })

  test('successful sign-in stores token and navigates to /dashboard', async () => {
    server.use(
      http.post('/v1/sign-in', () => HttpResponse.json({ access_token: 'tok-1' })),
    )

    renderLogin()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.type(screen.getByLabelText(/Password/i), 'pw')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(localStorage.getItem('igni_token')).toBe('tok-1')
  })

  test('a sign-in holding an admin-issued password goes to choose one, then where it was going', async () => {
    server.use(
      http.post('/v1/sign-in', () =>
        HttpResponse.json({ access_token: 'tok-temp', token_type: 'bearer', password_change_required: true }),
      ),
    )

    renderWithProviders(
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/choose-password" element={<ChoosePasswordStub />} />
        <Route path="/dashboard" element={<DashboardStub />} />
      </Routes>,
      { route: '/login?returnTo=%2Fcli-auth%3Fport%3D51234' },
    )
    await userEvent.type(screen.getByLabelText(/Email address/i), 'new@acme.io')
    await userEvent.type(screen.getByLabelText(/Password/i), 'Temp-Passw0rd!')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    expect(await screen.findByTestId('choose-password')).toHaveTextContent(
      `?returnTo=${encodeURIComponent('/cli-auth?port=51234')}`,
    )
    expect(localStorage.getItem('igni_token')).toBe('tok-temp')
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument()
  })

  test('surfaces "Invalid email or password" on 401', async () => {
    server.use(
      http.post('/v1/sign-in', () =>
        HttpResponse.json({ detail: 'Invalid email or password' }, { status: 401 }),
      ),
    )

    renderLogin()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.type(screen.getByLabelText(/Password/i), 'bad')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    expect(await screen.findByText(/Invalid email or password/i)).toBeInTheDocument()
  })

  test("a rejected password is shown in the server's words, without the validator prefix", async () => {
    server.use(
      http.post('/v1/sign-in', () =>
        HttpResponse.json({ detail: [{ msg: `Value error, ${PASSWORD_TOO_LONG}` }] }, { status: 422 }),
      ),
    )

    renderLogin()
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.type(screen.getByLabelText(/Password/i), 'too-long-to-hash')
    await userEvent.click(screen.getByRole('button', { name: /^Sign in$/i }))

    expect(await screen.findByText(PASSWORD_TOO_LONG)).toBeInTheDocument()
    expect(screen.queryByText(/Value error/)).not.toBeInTheDocument()
  })

  test('switching to code method sends OTP and moves to code step', async () => {
    server.use(
      http.post('/v1/send-sign-in-code', () => HttpResponse.json({ ok: true })),
    )

    renderLogin()
    await userEvent.click(screen.getByRole('button', { name: /Email me a sign-in code/i }))
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send sign-in code/i }))

    expect(await screen.findByRole('heading', { name: /Enter verification code/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/Verification code/i)).toBeInTheDocument()
  })
})
