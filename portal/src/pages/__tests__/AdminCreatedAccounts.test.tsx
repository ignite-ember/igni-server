/**
 * The team page's admin-created accounts: "Create account" and a member's
 * "Reset password", each showing the temporary password once.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { TeamPage } from '../TeamPage'

const TEMPORARY = 'Kx7#mQ2-pLw9=Zr4!aBc'

function meAs(role: 'admin' | 'member') {
  return {
    user_id: 'admin-1',
    email: 'admin@acme.io',
    full_name: 'Ada',
    created_at: '2026-01-01T00:00:00Z',
    role,
    pending_email: null,
    auth_provider: 'email',
    org_id: 'org-1',
    org_slug: 'acme',
    org_display_name: 'Acme',
    organizations: [{ id: 'org-1', slug: 'acme', display_name: 'Acme', role }],
  }
}

function member(id: string, email: string, status: 'active' | 'invited' | 'deactivated', fullName: string | null) {
  return {
    id,
    user_id: id,
    email,
    full_name: fullName,
    role: id === 'admin-1' ? 'admin' : 'member',
    status,
    total_requests: 0,
    total_tokens: 0,
    last_active: null,
    joined_at: '2026-02-01T00:00:00Z',
    assigned_by: null,
  }
}

const TEAM = {
  members: [
    member('admin-1', 'admin@acme.io', 'active', 'Ada'),
    member('u-2', 'bob@acme.io', 'active', 'Bob'),
    member('u-3', 'later@acme.io', 'invited', null),
    member('u-4', 'gone@acme.io', 'deactivated', 'Gwen'),
  ],
  total: 4,
}

function serveTeam(role: 'admin' | 'member' = 'admin') {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(meAs(role))),
    http.get('/v1/portal/team', () => HttpResponse.json(TEAM)),
  )
}

async function openMenuFor(name: RegExp) {
  await userEvent.click(screen.getByRole('button', { name }))
  return screen.findByRole('menu')
}

/** The team has loaded; open the Add people dialog. */
async function openAdd() {
  await screen.findByText('Bob')
  await userEvent.click(screen.getByRole('button', { name: 'Add people' }))
  await screen.findByRole('dialog', { name: 'Add people' })
}

async function chooseTemporaryPassword() {
  await userEvent.click(screen.getByLabelText('Set a temporary password'))
}

describe('Add team member: how they get in', () => {
  test('an emailed invite is the default, with the display name left to sign-up', async () => {
    serveTeam()

    renderWithProviders(<TeamPage />)
    await openAdd()

    expect(screen.getByRole('form', { name: 'Add team member' })).toBeInTheDocument()
    expect(screen.getByLabelText('Email an invite')).toBeChecked()
    expect(screen.getByRole('button', { name: /^Send invite$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Create account$/ })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Set when they sign up')).toBeDisabled()
    expect(screen.getByText(/They sign up with a code sent to this address/)).toBeInTheDocument()
    expect(screen.getByText(/they choose their own at first sign-in/)).toBeInTheDocument()
  })

  test('choosing a temporary password turns the button into Create account and opens the name', async () => {
    serveTeam()

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()

    expect(screen.getByRole('button', { name: /^Create account$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Send invite$/ })).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('Optional')).toBeEnabled()
  })

  test('switching back to an invite sends an invite, not an account', async () => {
    serveTeam()
    const asked: string[] = []
    server.use(
      http.post('/v1/portal/team/invite', async ({ request }) => {
        asked.push(`invite ${JSON.stringify(await request.json())}`)
        return HttpResponse.json({ ...member('u-9', 'nia@acme.io', 'invited', null), invite_url: 'x', emailed: true })
      }),
      http.post('/v1/portal/team/accounts', () => {
        asked.push('accounts')
        return HttpResponse.json({}, { status: 201 })
      }),
    )

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()
    await userEvent.click(screen.getByLabelText('Email an invite'))
    await userEvent.type(screen.getByPlaceholderText('colleague@company.com'), 'nia@acme.io')
    await userEvent.click(screen.getByRole('button', { name: /^Send invite$/ }))

    expect(await screen.findByText('Invite sent to nia@acme.io.')).toBeInTheDocument()
    expect(asked).toEqual(['invite {"email":"nia@acme.io","role":"member"}'])
  })
})

describe('The members list', () => {
  test('says who still holds a temporary password instead of calling them Active', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () =>
        HttpResponse.json({
          members: [
            member('admin-1', 'admin@acme.io', 'active', 'Ada'),
            { ...member('u-9', 'nia@acme.io', 'active', 'Nia'), must_change_password: true },
          ],
          total: 2,
        }),
      ),
    )

    renderWithProviders(<TeamPage />)
    const nia = await screen.findByRole('listitem', { name: 'Nia' })
    const ada = screen.getByRole('listitem', { name: 'Ada' })

    // A panel of its own, and the chip on the card.
    expect(within(screen.getByRole('region', { name: 'Password not set' })).getByRole('listitem', { name: 'Nia' })).toBeInTheDocument()
    expect(within(nia).getByText('Password not set')).toBeInTheDocument()
    // An ordinary active account carries no state chip at all.
    expect(within(ada).queryByText('Password not set')).not.toBeInTheDocument()
    expect(within(ada).queryByText('Active')).not.toBeInTheDocument()
  })
})

describe('Create account', () => {
  test('an admin creates one and sees the temporary password once, with a copy button', async () => {
    serveTeam()
    let sent: unknown = null
    server.use(
      http.post('/v1/portal/team/accounts', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(
          { ...member('u-9', 'nia@acme.io', 'active', 'Nia'), temporary_password: TEMPORARY, invitation_converted: false },
          { status: 201 },
        )
      }),
    )
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()
    await userEvent.type(screen.getByPlaceholderText('colleague@company.com'), ' nia@acme.io ')
    await userEvent.type(screen.getByPlaceholderText('Optional'), ' Nia ')
    await userEvent.click(screen.getByRole('button', { name: /^Create account$/ }))

    expect(await screen.findByText('Account created for nia@acme.io')).toBeInTheDocument()
    expect(sent).toEqual({ email: 'nia@acme.io', full_name: 'Nia', role: 'member' })
    expect(screen.getByLabelText('Temporary password')).toHaveValue(TEMPORARY)
    expect(screen.getByText(/You will not see this password again/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Copy password/ }))
    expect(writeText).toHaveBeenCalledWith(TEMPORARY)
    expect(await screen.findByRole('button', { name: /Copied/ })).toBeInTheDocument()
  })

  test('the password is gone once the notice is dismissed', async () => {
    serveTeam()
    server.use(
      http.post('/v1/portal/team/accounts', () =>
        HttpResponse.json(
          { ...member('u-9', 'nia@acme.io', 'active', null), temporary_password: TEMPORARY, invitation_converted: false },
          { status: 201 },
        ),
      ),
    )

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()
    await userEvent.type(screen.getByPlaceholderText('colleague@company.com'), 'nia@acme.io')
    await userEvent.click(screen.getByRole('button', { name: /^Create account$/ }))
    expect(await screen.findByDisplayValue(TEMPORARY)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Dismiss/i }))

    expect(screen.queryByDisplayValue(TEMPORARY)).not.toBeInTheDocument()
  })

  test("the server's refusal is shown as it says it", async () => {
    serveTeam()
    server.use(
      http.post('/v1/portal/team/accounts', () =>
        HttpResponse.json(
          { detail: 'bob@acme.io already has an account. Reset their password from their row instead.' },
          { status: 409 },
        ),
      ),
    )

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()
    await userEvent.type(screen.getByPlaceholderText('colleague@company.com'), 'bob@acme.io')
    await userEvent.click(screen.getByRole('button', { name: /^Create account$/ }))

    expect(
      await screen.findByText('bob@acme.io already has an account. Reset their password from their row instead.'),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument()
  })

  test('an address that is not one is caught before anything is sent', async () => {
    serveTeam()
    let calls = 0
    server.use(
      http.post('/v1/portal/team/accounts', () => {
        calls += 1
        return HttpResponse.json({}, { status: 201 })
      }),
    )

    renderWithProviders(<TeamPage />)
    await openAdd()
    await chooseTemporaryPassword()
    await userEvent.type(screen.getByPlaceholderText('colleague@company.com'), 'not-an-address')
    await userEvent.click(screen.getByRole('button', { name: /^Create account$/ }))

    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('a member sees no Add team member card', async () => {
    serveTeam('member')

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    expect(screen.queryByRole('button', { name: 'Add people' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Set a temporary password')).not.toBeInTheDocument()
  })
})

describe('Reset password', () => {
  test('is offered for active and deactivated members, not for an invitation', async () => {
    serveTeam()

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    expect(within(await openMenuFor(/Actions for Bob/)).getByText('Reset password')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(within(await openMenuFor(/Actions for Gwen/)).getByText('Reset password')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(within(await openMenuFor(/Actions for later@acme\.io/)).queryByText('Reset password')).toBeNull()
  })

  test('asks first, then shows the member’s temporary password once', async () => {
    serveTeam()
    let target = ''
    server.use(
      http.post('/v1/portal/team/:userId/reset-password', ({ params }) => {
        target = String(params.userId)
        return HttpResponse.json({
          user_id: target,
          temporary_password: TEMPORARY,
          tokens_valid_after: '2026-12-01T12:00:01Z',
        })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(within(await openMenuFor(/Actions for Bob/)).getByText('Reset password'))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/signed out of every device/)).toBeInTheDocument()
    expect(target).toBe('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset password' }))

    expect(await screen.findByText('Password reset for bob@acme.io')).toBeInTheDocument()
    expect(target).toBe('u-2')
    expect(screen.getByLabelText('Temporary password')).toHaveValue(TEMPORARY)
    expect(screen.getByText(/They have been signed out everywhere/)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('cancelling sends nothing', async () => {
    serveTeam()
    let calls = 0
    server.use(
      http.post('/v1/portal/team/:userId/reset-password', () => {
        calls += 1
        return HttpResponse.json({})
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(within(await openMenuFor(/Actions for Bob/)).getByText('Reset password'))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test("a refusal is reported in the server's words", async () => {
    serveTeam()
    server.use(
      http.post('/v1/portal/team/:userId/reset-password', () =>
        HttpResponse.json({ detail: 'bob@acme.io signs in with oidc, so igni keeps no password for them.' }, { status: 409 }),
      ),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(within(await openMenuFor(/Actions for Bob/)).getByText('Reset password'))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Reset password' }))

    expect(await screen.findByText('bob@acme.io signs in with oidc, so igni keeps no password for them.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Temporary password')).not.toBeInTheDocument()
  })
})
