/**
 * PasswordResetPage — 3-step reset flow: email → code → new password.
 *
 *  - POST /send-reset-password-code generates a code.
 *  - "Continue" advances to password step (no server call until submit).
 *  - POST /reset-password completes the flow and shows a success banner.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { PASSWORD_TOO_LONG } from '../passwordRules'
import { PasswordResetPage } from '../PasswordResetPage'

describe('PasswordResetPage', () => {
  test('step 1: Send reset code is never disabled; an empty email is said on submit and sends nothing', async () => {
    let sent = 0
    server.use(http.post('/v1/send-reset-password-code', () => { sent += 1; return HttpResponse.json({ ok: true }) }))
    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })

    const btn = await screen.findByRole('button', { name: /Send reset code/i })
    expect(btn).toBeEnabled()
    await userEvent.click(btn)

    expect(await screen.findByText('Enter your email')).toBeInTheDocument()
    expect(sent).toBe(0)
  })

  test('the code goes on by itself at the sixth digit, and a short one is refused', async () => {
    server.use(http.post('/v1/send-reset-password-code', () => HttpResponse.json({ ok: true })))
    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send reset code/i }))

    const code = await screen.findByLabelText(/Reset code/i)
    await userEvent.type(code, '12a3')
    expect(code).toHaveValue('123')
    await userEvent.click(screen.getByRole('button', { name: /Continue/i }))
    expect(await screen.findByText('Enter the 6-digit code from the email')).toBeInTheDocument()

    await userEvent.type(code, '456')
    expect(await screen.findByLabelText(/New password/i)).toBeInTheDocument()
  })

  test('submitting email advances to code step', async () => {
    server.use(
      http.post('/v1/send-reset-password-code', () => HttpResponse.json({ ok: true })),
    )

    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send reset code/i }))

    expect(await screen.findByLabelText(/Reset code/i)).toBeInTheDocument()
    expect(screen.getByText(/a@b\.com/i)).toBeInTheDocument()
  })

  test('weak password shows inline missing-rule errors', async () => {
    server.use(
      http.post('/v1/send-reset-password-code', () => HttpResponse.json({ ok: true })),
    )

    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send reset code/i }))
    await userEvent.type(await screen.findByLabelText(/Reset code/i), '123456')

    await userEvent.type(await screen.findByLabelText(/New password/i), 'short')
    const rules = screen.getByRole('list', { name: 'Password rules' })
    expect(within(rules).getByText(/At least 8 characters/).closest('li')).toHaveAttribute('data-met', 'false')
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }))
    expect(await screen.findByText(/Still missing: at least 8 characters/)).toBeInTheDocument()
  })

  test('a password the server will not hash is refused before it is sent', async () => {
    let posts = 0
    server.use(
      http.post('/v1/send-reset-password-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/reset-password', () => {
        posts += 1
        return HttpResponse.json({ message: 'Password reset successfully' })
      }),
    )
    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send reset code/i }))
    await userEvent.type(await screen.findByLabelText(/Reset code/i), '123456')

    const tooLong = 'Aa1!' + 'x'.repeat(69)
    await userEvent.type(await screen.findByLabelText(/New password/i), tooLong)
    await userEvent.type(screen.getByLabelText(/Confirm password/i), tooLong)
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }))

    expect(await screen.findByText(PASSWORD_TOO_LONG)).toBeInTheDocument()
    expect(screen.queryByText(/Still missing/)).not.toBeInTheDocument()
    expect(posts).toBe(0)
  })

  test('happy path: completes reset and shows success banner', async () => {
    server.use(
      http.post('/v1/send-reset-password-code', () => HttpResponse.json({ ok: true })),
      http.post('/v1/reset-password', () =>
        HttpResponse.json({ message: 'Password reset successfully' }),
      ),
    )

    renderWithProviders(<PasswordResetPage />, { route: '/reset-password' })
    await userEvent.type(screen.getByLabelText(/Email address/i), 'a@b.com')
    await userEvent.click(screen.getByRole('button', { name: /Send reset code/i }))
    await userEvent.type(await screen.findByLabelText(/Reset code/i), '123456')

    await userEvent.type(await screen.findByLabelText(/New password/i), 'Str0ng!Pass')
    await userEvent.type(screen.getByLabelText(/Confirm password/i), 'Str0ng!Pass')
    await userEvent.click(screen.getByRole('button', { name: /Reset password/i }))

    expect(await screen.findByText(/Password reset successfully/i)).toBeInTheDocument()
    // Form replaced by "Back to sign in" link
    expect(screen.getByRole('link', { name: /Back to sign in/i })).toBeInTheDocument()
  })
})
