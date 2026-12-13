/**
 * ChoosePasswordPage — where an account holding an admin-issued password
 * chooses its own before anything else, then carries on where it was going.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { PASSWORD_TOO_LONG } from '../passwordRules'
import { ChoosePasswordPage } from '../ChoosePasswordPage'

const TEMPORARY = 'Temp-Passw0rd!'
const CHOSEN = 'Ch0sen-Passw0rd!'

function Landed() {
  const location = useLocation()
  return <div data-testid="landed">{`${location.pathname}${location.search}`}</div>
}

function renderPage(route = '/choose-password?returnTo=%2Fcli-auth%3Fport%3D51234') {
  localStorage.setItem('igni_token', 'temporary-session')
  return renderWithProviders(
    <Routes>
      <Route path="/choose-password" element={<ChoosePasswordPage />} />
      <Route path="*" element={<Landed />} />
    </Routes>,
    { route },
  )
}

async function fill(current: string, chosen: string, confirm = chosen) {
  await userEvent.type(screen.getByLabelText('Temporary password'), current)
  await userEvent.type(screen.getByLabelText('New password'), chosen)
  await userEvent.type(screen.getByLabelText('Confirm new password'), confirm)
}

const submit = () => screen.getByRole('button', { name: 'Set password and continue' })

describe('ChoosePasswordPage', () => {
  test('says why it is here', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { name: 'Choose your password' })).toBeInTheDocument()
    expect(screen.getByText(/Your admin gave you a temporary password/)).toBeInTheDocument()
  })

  test('the rules a new password breaks are listed, and it cannot be sent until it keeps them', async () => {
    renderPage()
    await fill(TEMPORARY, 'weak')

    const rules = screen.getByRole('list', { name: 'Password rules' })
    expect(within(rules).getByText(/One uppercase letter/).closest('li')).toHaveAttribute('data-met', 'false')
    // Never disabled: submitting says what is missing and sends nothing.
    expect(submit()).toBeEnabled()
    await userEvent.click(submit())
    expect(await screen.findByText(/Still missing: .*one uppercase letter/)).toBeInTheDocument()
  })

  test('the two new passwords must match', async () => {
    let calls = 0
    server.use(
      http.post('/v1/change-password', () => {
        calls += 1
        return HttpResponse.json({})
      }),
    )
    renderPage()
    await fill(TEMPORARY, CHOSEN, `${CHOSEN}x`)
    await userEvent.click(submit())

    expect(await screen.findByText("The two new passwords don't match")).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('keeping the temporary password is refused before it is sent', async () => {
    let calls = 0
    server.use(
      http.post('/v1/change-password', () => {
        calls += 1
        return HttpResponse.json({})
      }),
    )
    renderPage()
    await fill(TEMPORARY, TEMPORARY)
    await userEvent.click(submit())

    expect(
      await screen.findByText('Choose a password different from the temporary one.'),
    ).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('a password the server will not hash is refused before it is sent', async () => {
    let calls = 0
    server.use(
      http.post('/v1/change-password', () => {
        calls += 1
        return HttpResponse.json({})
      }),
    )
    renderPage()
    await fill(TEMPORARY, 'Aa1!' + 'x'.repeat(69))
    await userEvent.click(submit())

    expect(await screen.findByText(PASSWORD_TOO_LONG)).toBeInTheDocument()
    expect(screen.queryByText(/Still missing/)).not.toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('a chosen password stores the fresh session and carries on to the desktop app hand-off', async () => {
    let sent: unknown = null
    server.use(
      http.post('/v1/change-password', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ access_token: 'fresh-session', token_type: 'bearer', password_change_required: false })
      }),
    )
    renderPage()
    await fill(TEMPORARY, CHOSEN)
    await userEvent.click(submit())

    expect(await screen.findByTestId('landed')).toHaveTextContent('/cli-auth?port=51234')
    expect(sent).toEqual({ current_password: TEMPORARY, new_password: CHOSEN })
    expect(localStorage.getItem('igni_token')).toBe('fresh-session')
  })

  test('with nowhere to return to it goes to the dashboard, and never off this site', async () => {
    server.use(http.post('/v1/change-password', () => HttpResponse.json({ access_token: 'fresh-session' })))
    renderPage('/choose-password?returnTo=%2F%2Fevil.example.com')
    await fill(TEMPORARY, CHOSEN)
    await userEvent.click(submit())

    expect(await screen.findByTestId('landed')).toHaveTextContent('/dashboard')
  })

  test("a refusal is shown in the server's words and the session is kept", async () => {
    server.use(
      http.post('/v1/change-password', () =>
        HttpResponse.json({ detail: 'Your current password is not right.' }, { status: 403 }),
      ),
    )
    renderPage()
    await fill('Wr0ng-Passw0rd!', CHOSEN)
    await userEvent.click(submit())

    expect(await screen.findByText('Your current password is not right.')).toBeInTheDocument()
    expect(localStorage.getItem('igni_token')).toBe('temporary-session')
  })
})
