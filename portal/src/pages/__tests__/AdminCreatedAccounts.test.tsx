/**
 * The team page's admin-created accounts: who still holds a temporary
 * password, and a member's "Reset password", showing the new one once.
 * Creating an account is Team › Add people (AddPeoplePage.test.tsx).
 */
import { describe, expect, test } from 'vitest'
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

    // A tab of its own, and the chip on the card.
    expect(screen.getByRole('button', { name: /^Password not set/ })).toHaveTextContent('1')
    expect(within(nia).getByText('Password not set')).toBeInTheDocument()
    // An ordinary active account carries no state chip at all.
    expect(within(ada).queryByText('Password not set')).not.toBeInTheDocument()
    expect(within(ada).queryByText('Active')).not.toBeInTheDocument()
  })
})

describe('Adding people', () => {
  // Adding them, by invite or with a temporary password, is AddPeoplePage.test.tsx.
  test('a member sees no Add people', async () => {
    serveTeam('member')

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    expect(screen.queryByRole('link', { name: 'Add people' })).not.toBeInTheDocument()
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
