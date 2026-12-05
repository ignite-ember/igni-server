/**
 * Team › Add people, a page of its own: one row per person, a role each,
 * and how they all get in — an emailed invite (the default) or an account
 * with a temporary password.
 *
 * Two regressions this carries over from the dialog it replaced. The
 * first is a lie: "Invite sent" said on a deployment with no mail relay,
 * where nothing was sent and the link that would have let the admin fix
 * it by hand was thrown away. The second is a lost secret: a temporary
 * password exists in one response only, so it must be shown — once — on
 * the page the admin lands on, and must not come back after.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { AddPeoplePage } from '../AddPeoplePage'
import { TeamPage } from '../TeamPage'
import { addedToast, listed } from '../../components/team/addedPeople'
import type { InvitedMember } from '../../types'

const TEMPORARY = 'Kx7#mQ2-pLw9=Zr4!aBc'
const INVITE_URL = 'https://igni.acme.internal/signup?email=new%40acme.test'

function person(email: string, role = 'member', status = 'invited', fullName: string | null = null) {
  return {
    id: `m-${email}`,
    user_id: `u-${email}`,
    email,
    full_name: fullName,
    role,
    status,
    total_requests: 0,
    total_tokens: 0,
    last_active: null,
    joined_at: '2026-08-29T00:00:00Z',
    assigned_by: null,
  }
}

/** Invites answered as the server would, each recorded; `emailed` says whether a relay sent it. */
function serveInvites({ emailed = true, refuse = [] as string[] } = {}) {
  const sent: unknown[] = []
  server.use(
    http.post('/v1/portal/team/invite', async ({ request }) => {
      const body = (await request.json()) as { email: string; role: string }
      if (refuse.includes(body.email)) {
        return HttpResponse.json({ detail: `A member with email ${body.email} already exists in this organization` }, { status: 409 })
      }
      sent.push(body)
      return HttpResponse.json({ ...person(body.email, body.role), invite_url: INVITE_URL, emailed })
    }),
  )
  return sent
}

function serveAccounts({ refuse = [] as string[] } = {}) {
  const sent: unknown[] = []
  server.use(
    http.post('/v1/portal/team/accounts', async ({ request }) => {
      const body = (await request.json()) as { email: string; full_name: string | null; role: string }
      if (refuse.includes(body.email)) {
        return HttpResponse.json({ detail: `${body.email} already has an account. Reset their password from their row instead.` }, { status: 409 })
      }
      sent.push(body)
      return HttpResponse.json(
        { ...person(body.email, body.role, 'active', body.full_name), temporary_password: `${TEMPORARY}-${body.email}`, invitation_converted: false },
        { status: 201 },
      )
    }),
  )
  return sent
}

function renderAt(route = '/team/add') {
  return renderWithProviders(
    <Routes>
      <Route path="/team/add" element={<AddPeoplePage />} />
      <Route path="/team" element={<TeamPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route },
  )
}

const email = (n?: number) => screen.getByRole('textbox', { name: n ? `Email address, person ${n}` : 'Email address' })

async function chooseTemporaryPassword() {
  await userEvent.click(screen.getByLabelText('Set a temporary password'))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the page', () => {
  test('is a page under Team, not a dialog', async () => {
    renderAt()

    expect(await screen.findByRole('heading', { level: 1, name: 'Add people' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Team' })).toHaveAttribute('href', '/team')
    expect(crumbs.getByText('Add people')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(email()).toHaveFocus()
  })

  test('Cancel goes back to Team', async () => {
    renderAt()

    await userEvent.click(await screen.findByRole('link', { name: 'Cancel' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Team' })).toBeInTheDocument()
  })

  test('Escape goes back to Team', async () => {
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')

    expect(await screen.findByRole('heading', { level: 1, name: 'Team' })).toBeInTheDocument()
  })

  test('is for org admins only', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member' })))
    renderAt()

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})

describe('how they get in', () => {
  test('an emailed invite is the default, and the name is left to sign-up', async () => {
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    expect(screen.getByLabelText('Email an invite')).toBeChecked()
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Display name' })).not.toBeInTheDocument()
    expect(screen.getByText(/They set their own name/)).toBeInTheDocument()
  })

  test('a temporary password makes the button Create account and asks for a display name', async () => {
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()

    expect(screen.getByRole('button', { name: 'Create account' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Display name' })).toBeEnabled()
  })

  test('switching back to an invite sends an invite, not an account', async () => {
    const invites = serveInvites()
    const accounts = serveAccounts()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()
    await userEvent.click(screen.getByLabelText('Email an invite'))
    await userEvent.type(email(), 'nia@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }))

    expect(await screen.findByText('Invite sent to nia@acme.io.')).toBeInTheDocument()
    expect(invites).toEqual([{ email: 'nia@acme.io', role: 'member' }])
    expect(accounts).toEqual([])
  })
})

describe('an emailed invite', () => {
  test('lands on Team and says it was sent, with no link to pass on', async () => {
    const sent = serveInvites({ emailed: true })
    renderAt()

    await userEvent.type(await screen.findByPlaceholderText('colleague@company.com'), 'new@acme.test')
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }))

    expect(await screen.findByText('Invite sent to new@acme.test.')).toBeInTheDocument()
    expect(await screen.findByRole('listitem', { name: 'Alex Chen' })).toBeInTheDocument()
    expect(screen.queryByText(/No email was sent/)).not.toBeInTheDocument()
    expect(sent).toEqual([{ email: 'new@acme.test', role: 'member' }])
  })

  // The whole point of the unsent-invite panel.
  test('with no mail relay, Team hands over the claim link and says nobody was notified', async () => {
    serveInvites({ emailed: false })
    renderAt()

    await userEvent.type(await screen.findByPlaceholderText('colleague@company.com'), 'new@acme.test')
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }))

    expect(await screen.findByText('No email was sent')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Team' })).toBeInTheDocument()
    expect(screen.queryByText('Invite sent to new@acme.test.')).not.toBeInTheDocument()
    expect(screen.getByText(/new@acme.test has not been notified/)).toBeInTheDocument()
    expect(screen.getByText(/claim the invite/)).toBeInTheDocument()
    expect(screen.getByDisplayValue(INVITE_URL)).toBeInTheDocument()
  })
})

describe('an account with a temporary password', () => {
  test('Team shows the password once, with a copy button', async () => {
    const sent = serveAccounts()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()
    await userEvent.type(email(), ' nia@acme.io ')
    await userEvent.type(screen.getByRole('textbox', { name: 'Display name' }), ' Nia ')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))

    expect(await screen.findByText('Account created for nia@acme.io')).toBeInTheDocument()
    expect(sent).toEqual([{ email: 'nia@acme.io', full_name: 'Nia', role: 'member' }])
    expect(screen.getByText('Added nia@acme.io')).toBeInTheDocument()
    expect(screen.getByLabelText('Temporary password')).toHaveValue(`${TEMPORARY}-nia@acme.io`)
    expect(screen.getByText(/You will not see this password again/)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: /Copy password/ }))
    expect(writeText).toHaveBeenCalledWith(`${TEMPORARY}-nia@acme.io`)
  })

  test('the password is not shown again after leaving Team and coming back', async () => {
    serveAccounts()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()
    await userEvent.type(email(), 'nia@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }))
    expect(await screen.findByDisplayValue(`${TEMPORARY}-nia@acme.io`)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'Add people' }))
    await userEvent.click(await screen.findByRole('link', { name: 'Cancel' }))

    expect(await screen.findByRole('heading', { level: 1, name: 'Team' })).toBeInTheDocument()
    expect(screen.queryByDisplayValue(`${TEMPORARY}-nia@acme.io`)).not.toBeInTheDocument()
  })
})

describe('several people at once', () => {
  test('one row each, a role each, sent in order; the toast names everyone', async () => {
    const sent = serveInvites()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await userEvent.type(email(), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    expect(email(2)).toHaveFocus()
    await userEvent.type(email(2), 'ben@acme.io')
    await userEvent.click(screen.getByRole('combobox', { name: 'Role, person 2' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Admin' }))
    await userEvent.click(screen.getByRole('button', { name: 'Send 2 invites' }))

    expect(await screen.findByText('Invites sent to ann@acme.io and ben@acme.io.')).toBeInTheDocument()
    expect(sent).toEqual([
      { email: 'ann@acme.io', role: 'member' },
      { email: 'ben@acme.io', role: 'admin' },
    ])
  })

  test('an empty extra row is left out, and a row can be removed', async () => {
    const sent = serveInvites()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await userEvent.type(email(), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(2), 'oops@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove oops@acme.io' }))
    expect(screen.queryByDisplayValue('oops@acme.io')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }))

    expect(await screen.findByText('Invite sent to ann@acme.io.')).toBeInTheDocument()
    expect(sent).toEqual([{ email: 'ann@acme.io', role: 'member' }])
  })

  test('each account gets its own password notice on Team', async () => {
    serveAccounts()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()
    await userEvent.type(email(), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(2), 'ben@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Create 2 accounts' }))

    expect(await screen.findByText('Account created for ann@acme.io')).toBeInTheDocument()
    expect(screen.getByText('Account created for ben@acme.io')).toBeInTheDocument()
    expect(screen.getByDisplayValue(`${TEMPORARY}-ann@acme.io`)).toBeInTheDocument()
    expect(screen.getByDisplayValue(`${TEMPORARY}-ben@acme.io`)).toBeInTheDocument()
  })
})

describe('what is wrong is said at the address it is about', () => {
  test('a missing address, before anything is sent', async () => {
    const sent = serveInvites()
    renderAt()

    await userEvent.click(await screen.findByRole('button', { name: 'Send invite' }))

    expect(email()).toHaveAccessibleDescription('Email is required')
    expect(email()).toHaveFocus()
    expect(sent).toEqual([])
  })

  test('an address that is not one, and the same address twice', async () => {
    const sent = serveInvites()
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await userEvent.type(email(), 'not-an-email')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(2), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(3), 'Ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Send 3 invites' }))

    expect(email(1)).toHaveAccessibleDescription('Enter a valid email address')
    expect(email(2)).not.toHaveAccessibleDescription()
    expect(email(3)).toHaveAccessibleDescription('This address is already in the list above')
    expect(sent).toEqual([])
  })

  test("the server's refusal stays on the page at that person's row; the others are added", async () => {
    const sent = serveInvites({ refuse: ['bob@acme.io'] })
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await userEvent.type(email(), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(2), 'bob@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Send 2 invites' }))

    // Ann was invited; Bob's row is all that is left, with the reason at his address.
    expect(await screen.findByText('Invite sent to ann@acme.io.')).toBeInTheDocument()
    expect(sent).toEqual([{ email: 'ann@acme.io', role: 'member' }])
    expect(screen.getByRole('heading', { level: 1, name: 'Add people' })).toBeInTheDocument()
    expect(screen.queryByDisplayValue('ann@acme.io')).not.toBeInTheDocument()
    expect(email()).toHaveValue('bob@acme.io')
    expect(email()).toHaveAccessibleDescription(/bob@acme.io already exists/)
  })

  test("an account made before a refused one shows its password here, since the page stays", async () => {
    serveAccounts({ refuse: ['bob@acme.io'] })
    renderAt()
    await screen.findByRole('heading', { level: 1, name: 'Add people' })

    await chooseTemporaryPassword()
    await userEvent.type(email(), 'ann@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add another person' }))
    await userEvent.type(email(2), 'bob@acme.io')
    await userEvent.click(screen.getByRole('button', { name: 'Create 2 accounts' }))

    expect(await screen.findByText('Account created for ann@acme.io')).toBeInTheDocument()
    expect(screen.getByDisplayValue(`${TEMPORARY}-ann@acme.io`)).toBeInTheDocument()
    expect(email()).toHaveAccessibleDescription('bob@acme.io already has an account. Reset their password from their row instead.')
  })
})

describe('the toast', () => {
  const invite = (address: string, emailed: boolean) =>
    ({ kind: 'invited', invite: { ...person(address), invite_url: INVITE_URL, emailed } as InvitedMember }) as const

  test('names everyone, and who still needs a link', () => {
    expect(listed(['a', 'b', 'c'])).toBe('a, b and c')
    expect(addedToast([invite('a@x.io', true)])).toEqual({ title: 'Invite sent to a@x.io.' })
    expect(addedToast([invite('a@x.io', true), invite('b@x.io', false)])).toEqual({
      title: 'Invited a@x.io and b@x.io',
      body: 'No email was sent to b@x.io: pass on the link below.',
    })
  })
})
