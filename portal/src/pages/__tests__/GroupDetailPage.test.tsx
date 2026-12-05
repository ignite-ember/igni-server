/**
 * GroupDetailPage tests — covers group detail view with Members/Entries tabs.
 */
import { afterEach, describe, expect, test } from 'vitest'
import { http, HttpResponse, type HttpHandler } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, cleanup, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { GroupDetailPage } from '../GroupDetailPage'
import { Routes, Route } from 'react-router-dom'
import { chooseOption, offered } from '../../test/chooseOption'

afterEach(() => {
  cleanup()
  server.resetHandlers()
})

const GROUP_DATA = {
  id: 'g-1',
  org_id: 'demo-org-001',
  name: 'Engineering',
  description: 'The engineering team',
  mode: 'local_and_cloud',
  created_by_user_id: 'demo-user-001',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-15T00:00:00Z',
  member_count: 2,
  entry_count: 1,
}

const MEMBERS_DATA = {
  members: [
    {
      id: 'gm-1',
      user_id: 'u-1',
      group_id: 'g-1',
      full_name: 'Alice Smith',
      email: 'alice@ember.sh',
      added_by_user_id: 'demo-user-001',
      added_at: '2026-01-05T00:00:00Z',
    },
    {
      id: 'gm-2',
      user_id: 'u-2',
      group_id: 'g-1',
      full_name: 'Bob Jones',
      email: 'bob@ember.sh',
      added_by_user_id: 'demo-user-001',
      added_at: '2026-01-06T00:00:00Z',
    },
  ],
  total: 2,
}

const ENTRIES_DATA = {
  entries: [
    {
      id: 'or-1',
      group_id: 'g-1',
      kind: 'agents',
      entry_name: 'code-reviewer',
      content: '# Code Reviewer\nA helpful code reviewer.',
      content_type: 'markdown',
      enabled: true,
      created_by_user_id: 'demo-user-001',
      created_at: '2026-01-10T00:00:00Z',
      updated_at: '2026-01-10T00:00:00Z',
    },
  ],
  total: 1,
}

const TEAM_DATA = {
  members: [
    {
      id: 'm-1',
      user_id: 'demo-user-001',
      email: 'alex@ember.sh',
      full_name: 'Alex Chen',
      role: 'admin',
      status: 'active',
    },
    {
      id: 'm-2',
      user_id: 'u-3',
      email: 'carol@ember.sh',
      full_name: 'Carol White',
      role: 'member',
      status: 'active',
    },
  ],
}

describe('GroupDetailPage', () => {
  test('renders loading skeleton', () => {
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )
    // Level 1: the page title is the page's h1 (F131). While loading it
    // holds a skeleton rather than text, so it has no accessible name —
    // ``getByRole`` still finds it by role and level.
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })

  test('renders group name and tabs', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    expect(await screen.findByRole('heading', { name: 'Engineering' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^People/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /configuration/i })).toBeInTheDocument()
  })

  test('the description lives on the General tab, not in the header', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=settings' },
    )

    expect(await screen.findByRole('heading', { name: 'Engineering' })).toBeInTheDocument()
    expect(screen.getByText(/the engineering team/i)).toBeInTheDocument()
  })

  test('members tab shows member list', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/members', () => HttpResponse.json(MEMBERS_DATA)),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /^People/ }))
    expect(await screen.findByText('Alice Smith')).toBeInTheDocument()
    expect(screen.getByText('Bob Jones')).toBeInTheDocument()
  })

  test('members tab shows empty state when no members', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...GROUP_DATA, member_count: 0 })),
      http.get('/v1/portal/groups/:groupId/members', () => HttpResponse.json({ members: [], total: 0 })),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /^People/ }))
    expect(await screen.findByText('No one in this group yet')).toBeInTheDocument()
  })

  test('configuration tab heads each table with its kind', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /configuration/i }))

    // The kind is the table's heading, so "which of these are MCP
    // servers" is answered without reading a row.
    expect(await screen.findByRole('link', { name: 'code-reviewer' })).toBeInTheDocument()
    expect(screen.getByText('Agents')).toBeInTheDocument()
    // And a kind with nothing in it is not an empty table.
    expect(screen.queryByText('MCP Servers')).not.toBeInTheDocument()
  })

  test('configuration tab shows empty state when no entries', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...GROUP_DATA, entry_count: 0 })),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json({ entries: [], total: 0 })),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /configuration/i }))
    expect(await screen.findByText(/nothing configured yet/i)).toBeInTheDocument()
  })

  test('shows error banner when group load fails', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.error()),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    expect(await screen.findByText(/group not found/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /back to groups/i })).toBeInTheDocument()
  })

  test('non-admin overview has no edit affordances', async () => {
    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({
          user_id: 'u-1',
          email: 'alice@ember.sh',
          full_name: 'Alice Smith',
          created_at: '2026-01-01T00:00:00Z',
          role: 'member',
          pending_email: null,
          auth_provider: 'email',
          org_id: 'demo-org-001',
          org_slug: 'demo',
          org_display_name: 'Demo Org',
          organizations: [
            { id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role: 'member' },
          ],
        }),
      ),
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    expect(screen.queryByRole('button', { name: /edit/i })).not.toBeInTheDocument()
  })

  test('admin sees New entry link on the configuration tab', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
        <Route path="/groups/:id/entries/new" element={<div>New entry form</div>} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /configuration/i }))
    const link = await screen.findByRole('link', { name: /new entry/i })
    expect(link).toHaveAttribute('href', '/groups/g-1/entries/new')
  })

  test('clicking a row navigates to the edit page', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () =>
        HttpResponse.json(ENTRIES_DATA),
      ),
    )

    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
        <Route
          path="/groups/:id/entries/:entryId/edit"
          element={<div data-testid="edit-route">edit form</div>}
        />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('link', { name: /configuration/i }))

    // The card itself is now an <a href> — clicking the body
    // (anywhere outside the kebab action area) should follow the
    // link to the edit page. The kebab test above covers the
    // click navigation; here we just verify the link wiring.
    const card = await screen.findByRole('link', { name: /code-reviewer/i })
    expect(card).toHaveAttribute('href', '/groups/g-1/entries/or-1/edit')
    // The card root must be an <a>, not a <div> — verifies that
    // href rendered as the polymorphic tag, not the no-href fallback.
    expect(card.tagName).toBe('A')
  })

})

describe('Group model', () => {
  /** The picker lives on the Settings tab now — one home for the
   *  group's own configuration, rather than a control in the page
   *  header and another inside the entries list. */
  function renderSettings() {
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g1?tab=settings' },
    )
  }

  /**
   * A legal team should reach a LoRA adapter trained for legal review
   * without anyone typing its name. The list comes from the deployment
   * because adapter names are whatever somebody passed to
   * `--lora-modules`, and typing them from memory is how a group ends up
   * pointed at a model nothing serves.
   */
  function withGroup(entries: Record<string, unknown> = {}) {
    server.use(
      http.get('/v1/portal/groups/g1', () =>
        HttpResponse.json({
          id: 'g1',
          org_id: 'demo-org-001',
          name: 'Legal',
          description: null,
          default_model: null,
          created_by_user_id: 'u1',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          member_count: 0,
          entry_count: 0,
          ...entries,
        }),
      ),
      // The portal endpoint. /chat/models authenticates a different
      // scheme and answers 401, which the client turns into a logout.
      http.get('/v1/portal/inference/models', () =>
        HttpResponse.json({ models: ['igni-1.0-27b', 'legal-reviewer'] }),
      ),
    )
  }

  test('never calls the client endpoint, which would log the admin out', async () => {
    // /chat/models authenticates a real user JWT. The portal session is
    // a different scheme, so it answers 401 — and the API client treats
    // any 401 as an expired session and clears the token. Opening this
    // page used to do exactly that.
    localStorage.setItem('igni_token', 'a-valid-looking-token')
    let calledClientEndpoint = false
    withGroup()
    server.use(
      http.get('/v1/chat/models', () => {
        calledClientEndpoint = true
        return new HttpResponse(null, { status: 401 })
      }),
    )

    renderSettings()

    await screen.findByRole('combobox', { name: 'Default model' })
    await offered('legal-reviewer')
    expect(calledClientEndpoint).toBe(false)
    expect(localStorage.getItem('igni_token')).not.toBeNull()
  })

  test('shows the deployment default when nothing is pinned', async () => {
    withGroup()
    renderSettings()

    expect(await screen.findByRole('combobox', { name: 'Default model' })).toHaveTextContent('Server default')
  })

  test('shows the pinned adapter when there is one', async () => {
    withGroup({ default_model: 'legal-reviewer' })
    renderSettings()

    await offered('legal-reviewer')
    expect(screen.getByRole('combobox', { name: 'Default model' })).toHaveTextContent('legal-reviewer')
  })

  test('picking one sends it to the group', async () => {
    let patched: unknown = null
    withGroup()
    server.use(
      http.patch('/v1/portal/groups/g1', async ({ request }) => {
        patched = await request.json()
        return HttpResponse.json({})
      }),
    )

    renderSettings()
    await offered('legal-reviewer')
    await chooseOption(screen.getByRole('combobox', { name: 'Default model' }), 'legal-reviewer')

    await waitFor(() => expect(patched).toEqual({ default_model: 'legal-reviewer' }))
  })

  test('clearing it sends an empty string, not null', async () => {
    // Null already means "not supplied" on a partial update, so it
    // cannot also mean "clear".
    let patched: unknown = null
    withGroup({ default_model: 'legal-reviewer' })
    server.use(
      http.patch('/v1/portal/groups/g1', async ({ request }) => {
        patched = await request.json()
        return HttpResponse.json({})
      }),
    )

    renderSettings()
    await offered('legal-reviewer')
    await chooseOption(screen.getByRole('combobox', { name: 'Default model' }), 'Server default')

    await waitFor(() => expect(patched).toEqual({ default_model: '' }))
  })
})


describe('the group holding what igni ships', () => {
  /**
   * It is read-only: the copy of the distribution, and the group every
   * other one starts from. An org that edited it would have no
   * reference point left and nothing to copy. The server refuses the
   * writes; these are about not offering them in the first place.
   */
  function withDefault(isDefault: boolean) {
    server.use(
      http.get('/v1/portal/groups/g1', () =>
        HttpResponse.json({
          id: 'g1',
          org_id: 'demo-org-001',
          name: isDefault ? 'Default' : 'Legal',
          description: null,
          default_model: null,
          is_default: isDefault,
          mode: 'local_and_cloud',
          created_by_user_id: 'u1',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          member_count: 0,
          entry_count: 1,
        }),
      ),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
      http.get('/v1/portal/groups/g1/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g1?tab=entries' },
    )
  }

  test('says what it is', async () => {
    withDefault(true)

    expect(await screen.findByText(/this is what igni ships/i)).toBeInTheDocument()
  })

  test('offers no way to add to it', async () => {
    withDefault(true)

    await screen.findByText(/this is what igni ships/i)
    expect(screen.queryByRole('link', { name: /new entry/i })).not.toBeInTheDocument()
  })

  test('an ordinary group offers a way to add one', async () => {
    withDefault(false)

    expect(await screen.findByRole('link', { name: /new entry/i })).toBeInTheDocument()
  })

  test('its entries still open, because reading them is the point', async () => {
    withDefault(true)

    expect(await screen.findByRole('link', { name: /code-reviewer/i })).toBeInTheDocument()
  })
})

describe('deleting an entry', () => {
  /**
   * It takes something away from everyone in the group on their next
   * sync, so it asks first — the same shape the Members tab uses for
   * removing somebody.
   */
  function renderConfiguration() {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=entries' },
    )
  }

  test('asks before it deletes', async () => {
    let deleted = false
    renderConfiguration()
    server.use(
      http.delete('/v1/portal/groups/:groupId/entries/:entryId', () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /actions for code-reviewer/i }))
    await user.click(await screen.findByRole('menuitem', { name: /delete/i }))

    // The dialog is up and nothing has happened yet.
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(deleted).toBe(false)
  })

  test('cancelling leaves it alone', async () => {
    let deleted = false
    renderConfiguration()
    server.use(
      http.delete('/v1/portal/groups/:groupId/entries/:entryId', () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /actions for code-reviewer/i }))
    await user.click(await screen.findByRole('menuitem', { name: /delete/i }))
    await user.click(await screen.findByRole('button', { name: /cancel/i }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(deleted).toBe(false)
  })

  test('confirming sends the delete', async () => {
    let deleted = false
    renderConfiguration()
    server.use(
      http.delete('/v1/portal/groups/:groupId/entries/:entryId', () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )

    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /actions for code-reviewer/i }))
    await user.click(await screen.findByRole('menuitem', { name: /delete/i }))
    const dialog = await screen.findByRole('alertdialog')
    await user.click(within(dialog).getByRole('button', { name: /delete/i }))

    await waitFor(() => expect(deleted).toBe(true))
  })
})

describe('the General tab', () => {
  /**
   * It leads, because "what is this group" is the question somebody
   * arrives with. Members and Configuration answer follow-ups.
   */
  function renderGroup(route = '/groups/g-1') {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route },
    )
  }

  test('is what you land on', async () => {
    renderGroup()

    // Its settings, rather than the people.
    expect(await screen.findByRole('region', { name: 'Where igni runs' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'At a glance' })).toBeInTheDocument()
  })

  test('counts the people in the group, in the summary line', async () => {
    renderGroup()

    expect(await screen.findByRole('link', { name: '2 people' })).toBeInTheDocument()
  })

  test('counts what the group ships, by kind', async () => {
    renderGroup()

    // The counts arrive with the entries, as chips beside the total.
    const byKind = await screen.findByLabelText('By kind')
    expect(within(byKind).getByText('1 agent')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '1 tool & agent' })).toHaveAttribute('href', '/groups/g-1?tab=entries')
  })

  test('says nothing about kinds the group does not ship', async () => {
    // A wall of zeroes is not an overview.
    renderGroup()
    const byKind = await screen.findByLabelText('By kind')

    expect(within(byKind).getAllByText(/\d/)).toHaveLength(1)
    expect(within(byKind).queryByText(/workflow/)).not.toBeInTheDocument()
  })

  test('editing the description opens a page, not a dialog', async () => {
    renderGroup()

    const edit = await screen.findByRole('link', { name: 'Edit name and description' })
    expect(edit).toHaveAttribute('href', '/groups/g-1/edit')
  })
})

describe('the tab counts', () => {
  /** The count is its own pill beside the label, and a tab is a link to its own address. */
  test('the count is a pill beside the label', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    const tab = await screen.findByRole('link', { name: /^People/ })
    expect(tab.querySelector('.count-pill')).toHaveTextContent('2')
    expect(tab).toHaveAttribute('href', '/groups/g-1?tab=members')
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  })
})

describe('GroupDetailPage extensions tab', () => {
  const EXTENSIONS = {
    extensions: [
      {
        extension_id: 'igni.codeindex',
        name: 'CodeIndex',
        description: 'Semantic code intelligence.',
        service_url: 'https://codeindex.example.com',
        enabled: false,
      },
    ],
  }

  test('an approved extension is off until the admin switches it on', async () => {
    const switched: Array<{ id: string; enabled: boolean }> = []
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/extensions', () => HttpResponse.json(EXTENSIONS)),
      http.put('/v1/portal/groups/:groupId/extensions/:extensionId', async ({ params, request }) => {
        const body = (await request.json()) as { enabled: boolean }
        switched.push({ id: String(params.extensionId), enabled: body.enabled })
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=extensions' },
    )

    expect(await screen.findByText('CodeIndex')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'https://codeindex.example.com' })).toBeInTheDocument()
    const toggle = screen.getByRole('switch', { name: 'CodeIndex' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')

    await userEvent.click(toggle)

    await waitFor(() => expect(switched).toEqual([{ id: 'igni.codeindex', enabled: true }]))
  })

  test('with nothing approved it says where extensions come from', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/extensions', () => HttpResponse.json({ extensions: [] })),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=extensions' },
    )

    expect(await screen.findByText(/once your organisation enables it under Extensions/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Extensions' })).toHaveAttribute('href', '/extensions')
  })

  test('an enabled extension whose service has not sent it yet is named, not sent to Extensions to enable', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/:groupId/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/:orgId/extensions', () =>
        HttpResponse.json({
          org_id: 'demo-org-001',
          awaiting: 0,
          new: 0,
          extensions: [
            { client_id: 'c-1', name: 'CodeIndex', service_url: 'http://codeindex.internal:8100', extension: null, service_grants: [], approved: true, decided_at: '2026-12-01T00:00:00Z', new: false },
            { client_id: 'c-2', name: 'Artifacts', service_url: 'http://artifacts.internal:8200', extension: null, service_grants: [], approved: false, decided_at: null, new: true },
          ],
        }),
      ),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=extensions' },
    )

    expect(await screen.findByText('No extensions to give yet')).toBeInTheDocument()
    expect(screen.getByText(/CodeIndex is enabled for .+ but has not sent its extension to this server yet/)).toBeInTheDocument()
    expect(screen.queryByText(/Artifacts/)).not.toBeInTheDocument()
  })
})

describe('moving people between groups', () => {
  /**
   * Everybody is in exactly one group, so the members tab moves people
   * rather than adding them: it shows the group each person is in now,
   * and taking someone out of a group puts them back in Default.
   */
  const GROUPS = {
    groups: [
      { ...GROUP_DATA, is_default: false },
      { ...GROUP_DATA, id: 'g-default', name: 'Default', is_default: true },
      { ...GROUP_DATA, id: 'g-legal', name: 'Legal', is_default: false },
    ],
    total: 3,
  }

  function render(isDefault = false) {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...GROUP_DATA, is_default: isDefault })),
      http.get('/v1/portal/groups/:groupId/members', () => HttpResponse.json(MEMBERS_DATA)),
      http.get('/v1/portal/team', () => HttpResponse.json(TEAM_DATA)),
      http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS)),
      http.get('/v1/portal/group-memberships', () =>
        HttpResponse.json({
          memberships: [
            { user_id: 'u-1', group_id: 'g-1', group_name: 'Engineering', is_default: false },
            { user_id: 'u-2', group_id: 'g-1', group_name: 'Engineering', is_default: false },
            { user_id: 'u-3', group_id: 'g-default', group_name: 'Default', is_default: true },
          ],
        }),
      ),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=members' },
    )
  }

  test('a member can be moved to another group', async () => {
    let posted: { group: string; body: unknown } | null = null
    server.use(
      http.post('/v1/portal/groups/:groupId/members', async ({ params, request }) => {
        posted = { group: String(params.groupId), body: await request.json() }
        return HttpResponse.json({ members: [], total: 0 })
      }),
    )
    render()

    await screen.findByText('Alice Smith')
    await userEvent.click(await screen.findByRole('button', { name: 'Move Alice Smith to another group' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Legal' }))
    // Moving changes what they get, so it asks first and says so.
    const dialog = await screen.findByRole('alertdialog', { name: 'Move Alice Smith to Legal?' })
    expect(dialog).toHaveTextContent('leaves Engineering')
    expect(dialog).toHaveTextContent('right away')
    expect(dialog).not.toHaveTextContent('next sync')
    expect(dialog).not.toHaveTextContent(/goes from/)
    expect(posted).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(posted).toEqual({ group: 'g-legal', body: { user_id: 'u-1' } }))
  })

  test('a move that changes where igni runs for them says so', async () => {
    render()
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          ...GROUPS,
          groups: GROUPS.groups.map((g) => (g.id === 'g-legal' ? { ...g, mode: 'cloud' } : g)),
        }),
      ),
    )

    await screen.findByText('Alice Smith')
    await userEvent.click(await screen.findByRole('button', { name: 'Move Alice Smith to another group' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Legal' }))

    expect(await screen.findByRole('alertdialog', { name: 'Move Alice Smith to Legal?' })).toHaveTextContent(
      'Alice Smith goes from local + cloud to cloud only.',
    )
  })

  test('removing someone to a Default that runs elsewhere says where they go', async () => {
    render()
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          ...GROUPS,
          groups: GROUPS.groups.map((g) => (g.is_default ? { ...g, mode: 'local' } : g)),
        }),
      ),
    )

    await screen.findByText('Alice Smith')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Alice Smith from Engineering' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Alice Smith from Engineering?' })
    expect(dialog).toHaveTextContent('right away')
    expect(dialog).toHaveTextContent('Alice Smith goes from local + cloud to local only.')
  })

  test('moving someone in from a group that runs elsewhere says so', async () => {
    render()
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          ...GROUPS,
          groups: GROUPS.groups.map((g) => (g.is_default ? { ...g, mode: 'cloud' } : g)),
        }),
      ),
    )

    await screen.findByText('Alice Smith')
    await userEvent.click(await screen.findByRole('button', { name: /move someone here/i }))
    await userEvent.click(await screen.findByRole('option', { name: /Carol White/ }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Move Carol White to Engineering?' })
    expect(dialog).toHaveTextContent('leaves Default and gets Engineering’s tools and agents instead, right away.')
    expect(dialog).toHaveTextContent('Carol White goes from cloud only to local + cloud.')
  })

  test('the picker says which group each person is in now', async () => {
    render()

    await screen.findByText('Alice Smith')
    await userEvent.click(await screen.findByRole('button', { name: /move someone here/i }))

    expect(await screen.findByText(/currently in default/i)).toBeInTheDocument()
  })

  test('removing says they go back to Default', async () => {
    render()

    await screen.findByText('Alice Smith')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Alice Smith from Engineering' }))

    expect(await screen.findByText(/go back to the default group/i)).toBeInTheDocument()
  })

  test('nobody is removed from the Default group, only moved', async () => {
    render(true)

    await screen.findByText('Alice Smith')
    expect(screen.queryByRole('button', { name: /^remove/i })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /to another group$/ }).length).toBe(2)
  })
})

describe('copying a group', () => {
  test('copies it under a new name and opens the copy', async () => {
    let body: unknown = null
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.post('/v1/portal/groups/g-1/copy', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...GROUP_DATA, id: 'g-copy', name: 'Platform' }, { status: 201 })
      }),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
        <Route path="/groups/g-copy" element={<p>The copy</p>} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await userEvent.click(screen.getByRole('button', { name: 'Actions for Engineering' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Copy group' }))
    const dialog = await screen.findByRole('dialog')
    const name = within(dialog).getByRole('textbox')
    expect(name).toHaveValue('Engineering (copy)')
    await userEvent.clear(name)
    await userEvent.type(name, 'Platform')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }))

    await waitFor(() => expect(body).toEqual({ name: 'Platform' }))
    expect(await screen.findByText('The copy')).toBeInTheDocument()
  })

  test('only an admin is offered it', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/me', () =>
        HttpResponse.json({ user_id: 'u-9', email: 'm@ember.sh', role: 'member', org_id: 'demo-org-001' }),
      ),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    expect(screen.queryByRole('button', { name: /copy group/i })).not.toBeInTheDocument()
  })
})

describe('deleting a group', () => {
  function renderIt(group: Record<string, unknown> = {}) {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...GROUP_DATA, ...group })),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
        <Route path="/groups" element={<p>groups list</p>} />
      </Routes>,
      { route: '/groups/g-1' },
    )
  }

  test('asks first and names the consequence; Cancel deletes nothing', async () => {
    let deletes = 0
    server.use(http.delete('/v1/portal/groups/:groupId', () => { deletes += 1; return new HttpResponse(null, { status: 204 }) }))
    renderIt()
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Engineering' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete group' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Engineering?' })
    expect(dialog).toHaveTextContent(/move back to Default/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(deletes).toBe(0)
  })

  test('says where igni runs for its people once they are in Default, when that changes', async () => {
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          groups: [
            { ...GROUP_DATA, mode: 'cloud' },
            { ...GROUP_DATA, id: 'g-default', name: 'Default', is_default: true, mode: 'local_and_cloud' },
          ],
          total: 2,
        }),
      ),
    )
    renderIt({ mode: 'cloud', member_count: 2 })
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Engineering' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete group' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Engineering?' })
    expect(dialog).toHaveTextContent('right away')
    expect(await within(dialog).findByText('Its 2 people go from cloud only to local + cloud.')).toBeInTheDocument()
  })

  test('confirming deletes it and returns to the list', async () => {
    let deleted = ''
    server.use(http.delete('/v1/portal/groups/:groupId', ({ params }) => { deleted = String(params.groupId); return new HttpResponse(null, { status: 204 }) }))
    renderIt()
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Engineering' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete group' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete group' }))
    expect(await screen.findByText('groups list')).toBeInTheDocument()
    expect(deleted).toBe(GROUP_DATA.id)
  })

  test("a refusal stays in the dialog in the server's words", async () => {
    server.use(http.delete('/v1/portal/groups/:groupId', () => HttpResponse.json({ detail: 'Move its people first.' }, { status: 409 })))
    renderIt()
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Engineering' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete group' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete group' }))
    expect(await screen.findByText('Move its people first.')).toBeInTheDocument()
  })

  test('the Default group cannot be deleted, only copied', async () => {
    renderIt({ is_default: true, name: 'Default' })
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Default' }))
    expect(screen.getByRole('menuitem', { name: 'Copy group' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete group' })).not.toBeInTheDocument()
  })

  test('a group with nothing in it warns that its members get no tools', async () => {
    renderIt({ entry_count: 0 })
    expect(await screen.findByText('Members of Engineering have no tools yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add tools' })).toBeInTheDocument()
  })
})

describe('the group page in the app model', () => {
  const ownHandlers: HttpHandler[] = []
  const use = (...handlers: HttpHandler[]) => ownHandlers.push(...handlers)
  /** Renders the page at `route`; handlers a test registered before this call still win. */
  function renderAt(route: string, group: Record<string, unknown> = {}) {
    const own = [...ownHandlers]
    ownHandlers.length = 0
    server.use(
      ...own,
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...GROUP_DATA, ...group })),
      http.get('/v1/portal/groups/:groupId/members', () => HttpResponse.json(MEMBERS_DATA)),
      http.get('/v1/portal/groups/:groupId/entries', () => HttpResponse.json(ENTRIES_DATA)),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
      http.get('/v1/portal/team', () =>
        HttpResponse.json({
          members: [
            { id: 'u-1', user_id: 'u-1', email: 'alice@ember.sh', full_name: 'Alice Smith', role: 'admin', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-01-01T00:00:00Z' },
            { id: 'u-2', user_id: 'u-2', email: 'bob@ember.sh', full_name: 'Bob Jones', role: 'member', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-01-01T00:00:00Z' },
            { id: 'u-3', user_id: 'u-3', email: 'carol@ember.sh', full_name: 'Carol White', role: 'member', status: 'active', total_requests: 0, total_tokens: 0, last_active: null, joined_at: '2026-01-01T00:00:00Z' },
          ],
        }),
      ),
      http.get('/v1/portal/groups', () => HttpResponse.json({ groups: [GROUP_DATA, { ...GROUP_DATA, id: 'g-legal', name: 'Legal' }], total: 2 })),
      http.get('/v1/portal/group-memberships', () =>
        HttpResponse.json({ memberships: [{ user_id: 'u-3', group_id: 'g-legal', group_name: 'Legal', is_default: false }] }),
      ),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route },
    )
  }

  test('each person on the People tab carries their rank pip, and an admin the chip echoing it', async () => {
    renderAt('/groups/g-1?tab=members')

    const alice = await screen.findByRole('listitem', { name: 'Alice Smith' })
    expect(within(alice).getByRole('img', { name: 'Admin' })).toBeInTheDocument()
    expect(within(alice).getByText('Admin')).toBeInTheDocument()
    const bob = screen.getByRole('listitem', { name: 'Bob Jones' })
    expect(within(bob).getByRole('img', { name: 'Member' })).toBeInTheDocument()
  })

  test('the one primary belongs to the tab: who to move in on People, what to add on Configuration, none on General', async () => {
    renderAt('/groups/g-1')
    await screen.findByRole('region', { name: 'Where igni runs' })
    expect(screen.queryByRole('button', { name: /move someone here/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /new entry/i })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: /^People/ }))
    expect(await screen.findByRole('button', { name: /move someone here/i })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /new entry/i })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: /configuration/i }))
    expect(await screen.findByRole('link', { name: /new entry/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /move someone here/i })).not.toBeInTheDocument()
  })

  test('moving someone here asks first, names the group they leave, then moves them', async () => {
    let posted: unknown = null
    server.use(
      http.post('/v1/portal/groups/:groupId/members', async ({ params, request }) => {
        posted = { group: params.groupId, body: await request.json() }
        return HttpResponse.json({})
      }),
    )
    renderAt('/groups/g-1?tab=members')

    await userEvent.click(await screen.findByRole('button', { name: /move someone here/i }))
    await userEvent.click(await screen.findByRole('option', { name: /Carol White/ }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Move Carol White to Engineering?' })
    expect(dialog).toHaveTextContent('leaves Legal')
    expect(posted).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(posted).toEqual({ group: 'g-1', body: { user_id: 'u-3' } }))
    expect(await screen.findByText('Carol White moved to Engineering')).toBeInTheDocument()
  })

  test('someone already here cannot be picked again', async () => {
    renderAt('/groups/g-1?tab=members')

    await userEvent.click(await screen.findByRole('button', { name: /move someone here/i }))
    expect(await screen.findByRole('option', { name: /Alice Smith/ })).toBeDisabled()
    expect(screen.getByRole('option', { name: /Alice Smith/ })).toHaveTextContent('Already here')
  })

  test('removing someone confirms, then sends them back to Default', async () => {
    let removed = ''
    server.use(
      http.delete('/v1/portal/groups/:groupId/members/:userId', ({ params }) => {
        removed = String(params.userId)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderAt('/groups/g-1?tab=members')

    await userEvent.click(await screen.findByRole('button', { name: 'Remove Bob Jones from Engineering' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Bob Jones from Engineering?' })
    expect(removed).toBe('')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removed).toBe('u-2'))
  })

  test('an entry card says what it is, from its front matter', async () => {
    use(
      http.get('/v1/portal/groups/:groupId/entries', () =>
        HttpResponse.json({
          entries: [{ ...ENTRIES_DATA.entries[0], content: '---\nname: code-reviewer\ndescription: Reviews a diff before it merges.\n---\nYou review.' }],
          total: 1,
        }),
      ),
    )
    renderAt('/groups/g-1?tab=entries')

    const card = await screen.findByRole('listitem', { name: 'code-reviewer' })
    expect(within(card).getByText('Reviews a diff before it merges.')).toBeInTheDocument()
    expect(within(card).getByText('Group default model')).toBeInTheDocument()
  })

  test('turning an entry off asks first, naming who stops getting it; turning it on does not', async () => {
    const patches: unknown[] = []
    server.use(
      http.patch('/v1/portal/groups/:groupId/entries/:entryId', async ({ request }) => {
        patches.push(await request.json())
        return HttpResponse.json({})
      }),
    )
    renderAt('/groups/g-1?tab=entries')

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for code-reviewer' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Turn off' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Turn off code-reviewer?' })
    expect(dialog).toHaveTextContent('The 2 people in Engineering stop getting it')
    expect(patches).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(patches).toEqual([{ enabled: false }]))
  })

  test('an entry that is off says so, and turns on without a question', async () => {
    const patches: unknown[] = []
    use(
      http.get('/v1/portal/groups/:groupId/entries', () =>
        HttpResponse.json({ entries: [{ ...ENTRIES_DATA.entries[0], enabled: false }], total: 1 }),
      ),
      http.patch('/v1/portal/groups/:groupId/entries/:entryId', async ({ request }) => {
        patches.push(await request.json())
        return HttpResponse.json({})
      }),
    )
    renderAt('/groups/g-1?tab=entries')

    const card = await screen.findByRole('listitem', { name: 'code-reviewer' })
    expect(within(card).getByText('Off')).toBeInTheDocument()
    await userEvent.click(within(card).getByRole('button', { name: 'Actions for code-reviewer' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Turn on' }))
    await waitFor(() => expect(patches).toEqual([{ enabled: true }]))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('deleting an entry names the people who lose it', async () => {
    renderAt('/groups/g-1?tab=entries')

    await userEvent.click(await screen.findByRole('button', { name: 'Actions for code-reviewer' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(await screen.findByRole('alertdialog', { name: 'Delete code-reviewer?' })).toHaveTextContent(
      'The 2 people in Engineering lose it on their next sync',
    )
  })

  test('an extension switch saves at once and says Saved', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId/extensions', () =>
        HttpResponse.json({ extensions: [{ extension_id: 'x', name: 'CodeIndex', description: 'Code search.', service_url: 'https://ci.example', enabled: false }] }),
      ),
      http.put('/v1/portal/groups/:groupId/extensions/:extensionId', () => new HttpResponse(null, { status: 204 })),
    )
    renderAt('/groups/g-1?tab=extensions')

    await userEvent.click(await screen.findByRole('switch', { name: 'CodeIndex' }))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test("an extension the server refuses says why on its card", async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId/extensions', () =>
        HttpResponse.json({ extensions: [{ extension_id: 'x', name: 'CodeIndex', description: '', service_url: 'https://ci.example', enabled: false }] }),
      ),
      http.put('/v1/portal/groups/:groupId/extensions/:extensionId', () => HttpResponse.json({ detail: 'The licence does not cover it.' }, { status: 403 })),
    )
    renderAt('/groups/g-1?tab=extensions')

    await userEvent.click(await screen.findByRole('switch', { name: 'CodeIndex' }))
    expect(await screen.findByText('The licence does not cover it.')).toBeInTheDocument()
  })

  test('a member is told who decides extensions', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'u-9', email: 'm@ember.sh', role: 'member', org_id: 'demo-org-001' })))
    renderAt('/groups/g-1?tab=extensions')

    expect(await screen.findByText(/only an organisation admin decides/i)).toBeInTheDocument()
  })
})

describe("the group's secrets", () => {
  const SECRET = { name: 'GITHUB_TOKEN', updated_at: '2026-01-15T00:00:00Z', updated_by: 'alex@ember.sh' }

  test('General no longer holds them', async () => {
    server.use(http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)))
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1' },
    )

    await screen.findByRole('heading', { name: 'Where igni runs' })
    expect(screen.queryByRole('heading', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Secrets' })).toHaveAttribute('href', expect.stringContaining('tab=secrets'))
  })

  test('an admin sees them by name on their own tab, for this group', async () => {
    server.use(
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/g-1/secrets', () => HttpResponse.json({ secrets: [SECRET] })),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=secrets' },
    )

    const section = (await screen.findByRole('heading', { name: 'Secrets' })).closest('section')!
    expect(await within(section).findByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(section).toHaveTextContent("Agents in this group's workspaces get these as environment variables")
    expect(within(section).getByRole('button', { name: 'Add secret' })).toBeInTheDocument()
  })

  test('a member who is not an admin does not see them', async () => {
    let asked = false
    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({
          user_id: 'u-1',
          email: 'alice@ember.sh',
          full_name: 'Alice Smith',
          created_at: '2026-01-01T00:00:00Z',
          role: 'member',
          pending_email: null,
          auth_provider: 'email',
          org_id: 'demo-org-001',
          org_slug: 'demo',
          org_display_name: 'Demo Org',
          organizations: [{ id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role: 'member' }],
        }),
      ),
      http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(GROUP_DATA)),
      http.get('/v1/portal/groups/g-1/secrets', () => {
        asked = true
        return HttpResponse.json({ secrets: [SECRET] })
      }),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GroupDetailPage />} />
      </Routes>,
      { route: '/groups/g-1?tab=secrets' },
    )

    await screen.findByRole('heading', { name: 'Engineering' })
    await screen.findByRole('heading', { name: 'Where igni runs' })
    expect(screen.queryByRole('heading', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(asked).toBe(false)
  })
})
