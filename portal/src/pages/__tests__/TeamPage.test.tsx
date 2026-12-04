/**
 * TeamPage — covers the observable shape of the members list:
 *  - members render with name/email + role + status badges
 *  - the current user's row hides the actions kebab (no self-edit)
 *  - members (non-admins) see no actions column AND no AddMemberForm
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes, useLocation } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { TeamPage } from '../TeamPage'

function meAs(role: 'admin' | 'member', userId = 'demo-user-001') {
  return {
    user_id: userId,
    email: 'me@ember.sh',
    full_name: 'Me',
    created_at: '2026-01-01T00:00:00Z',
    role,
    pending_email: null,
    auth_provider: 'email',
    org_id: 'demo-org-001',
    org_slug: 'demo',
    org_display_name: 'Demo Org',
    organizations: [
      { id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role },
    ],
  }
}

const TEAM_MEMBERS = {
  members: [
    {
      id: 'demo-user-001',
      user_id: 'demo-user-001',
      email: 'me@ember.sh',
      full_name: 'Me',
      role: 'admin',
      status: 'active',
      total_requests: 12,
      total_tokens: 4500,
      last_active: '2026-05-28T12:00:00Z',
      joined_at: '2026-01-01T00:00:00Z',
      assigned_by: null,
    },
    {
      id: 'u-2',
      user_id: 'u-2',
      email: 'bob@ember.sh',
      full_name: 'Bob',
      role: 'member',
      status: 'active',
      total_requests: 0,
      total_tokens: 0,
      last_active: null,
      joined_at: '2026-02-01T00:00:00Z',
      assigned_by: 'demo-user-001',
    },
    {
      id: 'u-3',
      user_id: 'u-3',
      email: 'pending@ember.sh',
      full_name: null,
      role: 'member',
      status: 'invited',
      total_requests: 0,
      total_tokens: 0,
      last_active: null,
      joined_at: '2026-05-01T00:00:00Z',
      assigned_by: 'demo-user-001',
    },
  ],
  total: 3,
}

function Where() {
  const { search } = useLocation()
  return <p data-testid="where">{search}</p>
}

describe('TeamPage', () => {
  test('renders members with role + status badges (admin view)', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)

    expect(await screen.findByText('Bob')).toBeInTheDocument()
    expect(screen.getByText('bob@ember.sh')).toBeInTheDocument()
    expect(screen.getByText('pending@ember.sh')).toBeInTheDocument()
    // The role is the tab a person is under.
    expect(screen.getByRole('button', { name: /^Admins/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Members/ })).toBeInTheDocument()
    // Only an unusual state gets a chip: no green "Active" pill.
    expect(screen.queryByText(/^Active$/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Invited/ })).toBeInTheDocument()
  })

  test('people are cards under header tabs by kind, with counts; the tab is kept in the URL', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(
      <Routes>
        <Route path="/team" element={<><TeamPage /><Where /></>} />
      </Routes>,
      { route: '/team' },
    )
    await screen.findByText('Bob')

    const tabs = screen.getByRole('group', { name: 'Show' })
    expect(within(tabs).getAllByRole('button').map((b) => b.textContent)).toEqual(['All3', 'Admins1', 'Members1', 'Invited1'])
    expect(within(tabs).getByRole('button', { name: /^All/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByRole('listitem', { name: 'Me' })).toHaveTextContent('12 requests')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()

    await userEvent.click(within(tabs).getByRole('button', { name: /^Invited/ }))
    expect(screen.getAllByRole('listitem').map((c) => c.getAttribute('aria-label'))).toEqual(['pending@ember.sh'])
    expect(screen.getByTestId('where')).toHaveTextContent('?tab=invited')
  })

  test('a tab named in the URL opens on that tab', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )
    renderWithProviders(<TeamPage />, { route: '/team?tab=members' })
    expect(await screen.findByRole('listitem', { name: 'Bob' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Me' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Members/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('search narrows the cards by name or address', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Search' }), 'pending')
    expect(screen.queryByText('Bob')).not.toBeInTheDocument()
    expect(screen.getByRole('listitem', { name: 'pending@ember.sh' })).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'Search' }), 'zzz')
    expect(screen.getByText('Nobody matches')).toBeInTheDocument()
  })

  test('admin sees a row menu on everyone else, and none on their own row', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)

    await screen.findByText('Bob')

    expect(screen.getByRole('button', { name: /Actions for Bob/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Actions for Me/i })).not.toBeInTheDocument()
  })

  test('a member menu never stacks two dividers between groups', async () => {
    // The role group used to close with a divider and the status item
    // open with another, drawing a double rule between them.
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    await userEvent.click(screen.getByRole('button', { name: /Actions for Bob/i }))
    const menu = await screen.findByRole('menu')
    const dividers = [...menu.querySelectorAll('[role="separator"]')]
    const doubled = dividers.filter((divider) => divider.nextElementSibling?.getAttribute('role') === 'separator')
    expect(dividers.length).toBeGreaterThan(0)
    expect(doubled).toHaveLength(0)
  })

  test('invited row exposes no Reactivate / Deactivate action', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    // u-3 (pending@ember.sh) is invited — open its kebab
    await userEvent.click(
      screen.getByRole('button', { name: /Actions for pending@ember\.sh/i }),
    )
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryByText(/Reactivate/i)).not.toBeInTheDocument()
    expect(within(menu).queryByText(/Deactivate/i)).not.toBeInTheDocument()
    // Role change stays; withdrawing the invitation is the row's own Cancel.
    expect(within(menu).getByText(/Change role/i)).toBeInTheDocument()
    expect(within(menu).queryByText(/Remove from team/i)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resend invite to pending@ember.sh' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel invite for pending@ember.sh' })).toBeInTheDocument()
  })

  test('Resend withdraws the invite and makes it again with the same role', async () => {
    const calls: string[] = []
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
      http.delete('/v1/portal/team/:userId', ({ params }) => {
        calls.push(`delete ${String(params.userId)}`)
        return new HttpResponse(null, { status: 204 })
      }),
      http.post('/v1/portal/team/invite', async ({ request }) => {
        calls.push(`invite ${JSON.stringify(await request.json())}`)
        return HttpResponse.json({ ...TEAM_MEMBERS.members[2], invite_url: 'https://x/signup', emailed: true })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(screen.getByRole('button', { name: 'Resend invite to pending@ember.sh' }))

    expect(await screen.findByText('Invite sent again to pending@ember.sh')).toBeInTheDocument()
    expect(calls).toEqual(['delete u-3', 'invite {"email":"pending@ember.sh","role":"member"}'])
  })

  test('Cancel on an invite asks first; keeping it sends nothing, confirming withdraws it', async () => {
    const deleted: string[] = []
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
      http.delete('/v1/portal/team/:userId', ({ params }) => {
        deleted.push(String(params.userId))
        return new HttpResponse(null, { status: 204 })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel invite for pending@ember.sh' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Cancel the invite for pending@ember.sh?' })
    expect(dialog).toHaveTextContent(/link in their email stops working/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
    expect(deleted).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'Cancel invite for pending@ember.sh' }))
    dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel invite' }))
    await vi.waitFor(() => expect(deleted).toEqual(['u-3']))
  })

  test('admin adds people from a dialog behind the one primary button', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)

    await screen.findByText('Bob')
    expect(screen.queryByPlaceholderText(/colleague@company.com/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add people' })
    expect(within(dialog).getByPlaceholderText(/colleague@company.com/i)).toHaveFocus()
    expect(within(dialog).getByRole('button', { name: /Send invite/i })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('member (non-admin) sees no Add team member card and no actions column', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('member'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)

    // Wait for any member-row data
    await screen.findByText('Bob')

    expect(screen.queryByPlaceholderText(/colleague@company.com/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Send invite/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Actions for /i })).not.toBeInTheDocument()
  })

  test('one h1, and the counts live on the tabs', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
    )

    renderWithProviders(<TeamPage />)

    expect(await screen.findByRole('button', { name: /^Admins/ })).toHaveTextContent('1')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  test('blankslate appears when team is empty', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json({ members: [], total: 0 })),
    )

    renderWithProviders(<TeamPage />)

    expect(await screen.findByText(/No team members yet/i)).toBeInTheDocument()
  })

  test('a member row offers Sign out everywhere, and asks first', async () => {
    // DEC-10/B5. Deactivating stops them reaching this organisation;
    // this withdraws the credential itself. Both are in the same menu,
    // one item apart, which is why it is behind a confirmation.
    let calls = 0
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
      http.post('/v1/portal/team/:userId/revoke-sessions', () => {
        calls += 1
        return HttpResponse.json({ user_id: 'u-2', tokens_valid_after: '2026-09-03T12:00:01Z' })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    await userEvent.click(screen.getByRole('button', { name: /Actions for Bob/i }))
    const menu = await screen.findByRole('menu')
    await userEvent.click(within(menu).getByText(/Sign out everywhere/i))

    expect(await screen.findByText(/stops working immediately/i)).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('confirming signs that member out and reports it', async () => {
    let target = ''
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
      http.post('/v1/portal/team/:userId/revoke-sessions', ({ params }) => {
        target = String(params.userId)
        return HttpResponse.json({ user_id: target, tokens_valid_after: '2026-09-03T12:00:01Z' })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')

    await userEvent.click(screen.getByRole('button', { name: /Actions for Bob/i }))
    const menu = await screen.findByRole('menu')
    await userEvent.click(within(menu).getByText(/Sign out everywhere/i))

    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: /Sign out everywhere/i }))

    // The id from the row, not the signed-in admin's: a mix-up here
    // would sign the operator out and leave the suspect logged in.
    await vi.waitFor(() => expect(target).toBe('u-2'))
    expect(await screen.findByText(/Signed out of every device/i)).toBeInTheDocument()
  })

  test("an admin keeps a member's secrets from the member's menu, by name and under that member", async () => {
    let sent: { userId: string; name: string; body: unknown } | null = null
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meAs('admin'))),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_MEMBERS)),
      http.get('/v1/portal/members/:userId/secrets', ({ params }) =>
        HttpResponse.json({
          secrets: params.userId === 'u-2' ? [{ name: 'BOBS_TOKEN', updated_at: '2026-05-28T12:00:00Z', updated_by: 'bob@ember.sh' }] : [],
        }),
      ),
      http.put('/v1/portal/members/:userId/secrets/:name', async ({ request, params }) => {
        sent = { userId: String(params.userId), name: String(params.name), body: await request.json() }
        return HttpResponse.json({ name: params.name, updated_at: '2026-05-28T12:00:00Z', updated_by: 'me@ember.sh' }, { status: 201 })
      }),
    )

    renderWithProviders(<TeamPage />)
    await screen.findByText('Bob')
    await userEvent.click(screen.getByRole('button', { name: /Actions for Bob/i }))
    await userEvent.click(within(await screen.findByRole('menu')).getByText('Secrets'))

    const dialog = await screen.findByRole('dialog', { name: "Bob's secrets" })
    expect(await within(dialog).findByText('BOBS_TOKEN')).toBeInTheDocument()
    expect(within(dialog).getByText(/Only Bob's own cloud igni's agents get these.*override group secrets of the same name/)).toBeInTheDocument()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))
    const add = screen.getByRole('dialog', { name: 'Add secret' })
    await userEvent.type(within(add).getByLabelText('Name'), 'NPM_TOKEN')
    await userEvent.type(within(add).getByLabelText('Value'), 's3cr3t')
    await userEvent.click(within(add).getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => sent).toEqual({ userId: 'u-2', name: 'NPM_TOKEN', body: { value: 's3cr3t' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
