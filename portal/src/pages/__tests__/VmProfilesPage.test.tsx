/**
 * Cloud workspace profiles: the organisation's profiles as cards, each
 * opening its own page (no dialog), a refused build's notice on its card,
 * who uses each (who gets which is the Assignments tab's), and approving apps' and
 * extensions' setup requests after a confirm that says what runs with
 * admin rights.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { VmProfilesPage } from '../VmProfilesPage'
import { BROWSER, BROWSER_REQUEST, EXTENSION_REQUEST, INTERNET_REQUEST, OVERVIEW, REFUSED_BUILD, STANDARD, TERMINAL_REQUEST } from '../../test/fixtures/vmProfiles'
import { Route, Routes } from 'react-router-dom'

const SUPER_ADMIN = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  org_id: 'demo-org-001',
  is_super_admin: true,
}

describe('VmProfilesPage', () => {
  test('lists the profiles, the default marked and one over the limits flagged', async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderWithProviders(<VmProfilesPage />)

    expect((await screen.findAllByText('Browser')).length).toBeGreaterThan(0)
    const grid = screen.getByRole('list', { name: 'Cloud workspace profiles' })
    expect(within(grid).getByText('Org default')).toBeInTheDocument()
    expect(within(grid).getByText("Over this server's limits")).toBeInTheDocument()
    expect(within(grid).getByText(/asks for more than this server allows/)).toBeInTheDocument()
    expect(within(grid).getByText('Never sleeps')).toBeInTheDocument()
    // Sizes in GB, never MiB.
    expect(grid).not.toHaveTextContent('MiB')
    expect(grid).toHaveTextContent(/GB, grows to \d+(\.\d)? GB · \d CPU/)
  })

  test('shows which profiles grant internet access', async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [OVERVIEW.profiles[0], { ...BROWSER, internet: true }] }),
      ),
    )

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findByLabelText('Browser grants internet access')).toHaveTextContent('Internet on')
    expect(screen.getByText('Internal only')).toBeInTheDocument()
  })

  test('shows which profiles open a terminal, and which keep the files closed', async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [{ ...STANDARD, terminal: true, files: true }, { ...BROWSER, terminal: false, files: false }] }),
      ),
    )

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findAllByText('Terminal')).toHaveLength(1)
    expect(screen.getAllByText('Files off')).toHaveLength(1)
  })

  test("shows how each profile treats an app's unused VM", async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findByText("An app's workspace is deleted after 30 days unused")).toBeInTheDocument()
    expect(screen.getByText("An app's unused workspace is kept")).toBeInTheDocument()
  })

  test('who gets which profile is not here but on Assignments, linked', async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findByRole('link', { name: 'Assignments' })).toHaveAttribute('href', '/cloud-workspaces?tab=assignments')
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryByText('Who gets which profile')).not.toBeInTheDocument()
  })

  test("a card says who uses it: its groups and the apps in no group, never an app in a group, whose own profile does nothing", async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({
          ...OVERVIEW,
          groups: [{ ...OVERVIEW.groups[0], vm_profile_id: 'p-browser' }],
          apps: [
            { id: 'a-alone', name: 'Alone bot', vm_profile_id: 'p-browser', group_id: null },
            { id: 'a-grouped', name: 'Grouped bot', vm_profile_id: 'p-browser', group_id: 'g-legal' },
          ],
        }),
      ),
    )

    renderWithProviders(<VmProfilesPage />)

    const card = await screen.findByRole('listitem', { name: 'Browser' })
    expect(card).toHaveTextContent('Used by Legal, Alone bot')
    expect(card).not.toHaveTextContent('Grouped bot')
  })

  test("shows the server's refusal for somebody who is not an admin", async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ detail: 'Only an admin of this organisation, or a super admin' }, { status: 403 }),
      ),
    )

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findByText('Only an admin of this organisation, or a super admin')).toBeInTheDocument()
  })

  describe('requests from apps and extensions', () => {
    const REQUESTS = '/v1/portal/orgs/demo-org-001/vm-profile-requests'

    test('shows exactly what would run as root, and says nothing runs before approval', async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [BROWSER_REQUEST] })),
      )

      renderWithProviders(<VmProfilesPage />)

      expect(await screen.findByText('App Review bot')).toBeInTheDocument()
      expect(screen.getByText('Waiting for you')).toBeInTheDocument()
      expect(screen.getByText(/@playwright\/mcp@0.0.84/)).toBeInTheDocument()
      expect(screen.getByLabelText('Setup script of App Review bot')).toHaveTextContent(
        'ln -sf /opt/chromium/chrome-linux/chrome /opt/google/chrome/chrome',
      )
      expect(screen.getByText(/Nothing they ask for runs until you approve it/)).toBeInTheDocument()
    })

    test('approves the version it showed', async () => {
      let sent: unknown = null
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [BROWSER_REQUEST] })),
        http.post(`${REQUESTS}/r-bot/approve`, async ({ request }) => {
          sent = await request.json()
          return HttpResponse.json({ ...BROWSER_REQUEST, state: 'approved', profile_id: 'p-bot' })
        }),
      )

      renderWithProviders(<VmProfilesPage />)
      await userEvent.click(await screen.findByRole('button', { name: 'Approve App Review bot' }))
      // It asks first, and says what runs with admin rights.
      const dialog = await screen.findByRole('alertdialog')
      expect(dialog).toHaveTextContent("Review bot's cloud workspace gets this profile, and its setup script runs with admin (root) rights")
      expect(sent).toBeNull()
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))
      await expect.poll(() => sent).toEqual({ version: 'v-browser-1' })
      expect(await screen.findByText('Approved: Review bot has its profile')).toBeInTheDocument()
    })

    test('rejects with a reason', async () => {
      let sent: unknown = null
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [BROWSER_REQUEST] })),
        http.post(`${REQUESTS}/r-bot/reject`, async ({ request }) => {
          sent = await request.json()
          return HttpResponse.json({ ...BROWSER_REQUEST, state: 'rejected' })
        }),
      )

      renderWithProviders(<VmProfilesPage />)
      await userEvent.type(
        await screen.findByRole('textbox', { name: 'Reason for rejecting App Review bot' }),
        'Use the shared browser profile',
      )
      await userEvent.click(screen.getByRole('button', { name: 'Reject App Review bot' }))

      await expect.poll(() => sent).toEqual({ reason: 'Use the shared browser profile' })
      expect(await screen.findByText(/the workspace keeps the profile it has/)).toBeInTheDocument()
    })

    test("shows the server's refusal when the request changed since it was read", async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [BROWSER_REQUEST] })),
        http.post(`${REQUESTS}/r-bot/approve`, () =>
          HttpResponse.json(
            { detail: 'The request has changed since it was read: read it again before approving' },
            { status: 409 },
          ),
        ),
      )

      renderWithProviders(<VmProfilesPage />)
      await userEvent.click(await screen.findByRole('button', { name: 'Approve App Review bot' }))
      await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Approve' }))
      expect(await screen.findByText(/has changed since it was read/)).toBeInTheDocument()
    })

    test("an app's request for internet access is shown as such, and approving it says so", async () => {
      let sent: unknown = null
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [INTERNET_REQUEST, BROWSER_REQUEST] })),
        http.post(`${REQUESTS}/r-web/approve`, async ({ request }) => {
          sent = await request.json()
          return HttpResponse.json({ ...INTERNET_REQUEST, state: 'approved', profile_id: 'p-web' })
        }),
      )

      renderWithProviders(<VmProfilesPage />)

      const asking = await screen.findByRole('region', { name: 'Request of App Web researcher' })
      expect(within(asking).getByText('Internet', { selector: '.hero-chip' })).toBeInTheDocument()
      expect(asking).toHaveTextContent(/its workspace could reach the internet/)
      const internal = screen.getByRole('region', { name: 'Request of App Review bot' })
      expect(internal).toHaveTextContent('No, internal only.')
      expect(screen.getByRole('button', { name: 'Approve App Review bot' })).toHaveTextContent(/^Approve$/)

      await userEvent.click(screen.getByRole('button', { name: 'Approve App Web researcher, with internet access' }))
      const dialog = await screen.findByRole('alertdialog', { name: 'Give App Web researcher internet access?' })
      expect(dialog).toHaveTextContent('may then reach the internet and send data out')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))
      await expect.poll(() => sent).toEqual({ version: 'v-web-1' })
    })

    test("an app's request for a terminal is shown as such, and approving it says what it gives", async () => {
      let sent: unknown = null
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [TERMINAL_REQUEST, INTERNET_REQUEST] })),
        http.post(`${REQUESTS}/r-term/approve`, async ({ request }) => {
          sent = await request.json()
          return HttpResponse.json({ ...TERMINAL_REQUEST, state: 'approved', profile_id: 'p-term' })
        }),
      )

      renderWithProviders(<VmProfilesPage />)

      const asking = await screen.findByRole('region', { name: 'Request of App Pair coder' })
      expect(within(asking).getByText('Terminal', { selector: '.hero-chip' })).toBeInTheDocument()
      expect(asking).toHaveTextContent('its users could open a terminal in their workspace and run any command')
      const other = screen.getByRole('region', { name: 'Request of App Web researcher' })
      expect(within(other).queryByText('Terminal', { selector: '.hero-chip' })).not.toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Approve App Pair coder, with a terminal' }))
      const dialog = await screen.findByRole('alertdialog', { name: 'Give App Pair coder a terminal?' })
      expect(dialog).toHaveTextContent('may open a terminal and run any command')
      expect(dialog).not.toHaveTextContent('internet')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))
      await expect.poll(() => sent).toEqual({ version: 'v-term-1' })
    })

    test('a request for both names both before it is approved', async () => {
      const both = { ...TERMINAL_REQUEST, requested: { ...TERMINAL_REQUEST.requested, internet: true } }
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [both] })),
      )

      renderWithProviders(<VmProfilesPage />)

      await userEvent.click(await screen.findByRole('button', { name: 'Approve App Pair coder, with internet access and a terminal' }))
      expect(await screen.findByRole('alertdialog', { name: 'Give App Pair coder internet access and a terminal?' })).toBeInTheDocument()
    })

    test("an extension's request over the limits cannot be approved", async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.get(REQUESTS, () => HttpResponse.json({ requests: [EXTENSION_REQUEST] })),
      )

      renderWithProviders(<VmProfilesPage />)

      expect(await screen.findByText('Extension Browser tools')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Approve Extension Browser tools' })).toBeDisabled()
      expect(screen.getByText(/more than this server allows, so it cannot be approved/)).toBeInTheDocument()
    })

    test('says when nobody has asked', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

      renderWithProviders(<VmProfilesPage />)

      expect(await screen.findByText('No app or extension has asked for anything.')).toBeInTheDocument()
    })
  })

  test('deleting a profile asks first and names who moves to the org default', async () => {
    let deleted = false
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, groups: OVERVIEW.groups.map((g) => ({ ...g, vm_profile_id: 'p-browser' })) }),
      ),
      http.delete('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', () => {
        deleted = true
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<VmProfilesPage />)

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Browser' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog).toHaveTextContent('Legal uses it and will move to the org default (Standard).')
    expect(deleted).toBe(false)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete profile' }))
    await expect.poll(() => deleted).toBe(true)
    // The org default cannot be deleted.
    expect(screen.queryByRole('button', { name: 'Delete Standard' })).not.toBeInTheDocument()
  })

  describe('each profile has its own page', () => {
    function renderTab() {
      return renderWithProviders(
        <Routes>
          <Route path="/cloud-workspaces" element={<VmProfilesPage />} />
          <Route path="/cloud-workspaces/profiles/:id" element={<p>The profile page</p>} />
        </Routes>,
        { route: '/cloud-workspaces?tab=profiles' },
      )
    }

    test("a card's name links to its page and its pencil opens it", async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))
      renderTab()

      expect(await screen.findByRole('link', { name: 'Browser' })).toHaveAttribute('href', '/cloud-workspaces/profiles/p-browser')
      await userEvent.click(screen.getByRole('button', { name: 'Edit Browser' }))
      expect(await screen.findByText('The profile page')).toBeInTheDocument()
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    test('New profile opens the page in create mode, not a dialog', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))
      renderWithProviders(
        <Routes>
          <Route path="/cloud-workspaces" element={<VmProfilesPage />} />
          <Route path="/cloud-workspaces/profiles/new" element={<p>The new profile page</p>} />
        </Routes>,
        { route: '/cloud-workspaces?tab=profiles' },
      )

      await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))

      expect(await screen.findByText('The new profile page')).toBeInTheDocument()
    })
  })

  describe('a card whose last build waits for a super admin', () => {
    const WAITING = { ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: REFUSED_BUILD }] }

    test('a super admin sees the notice, the short path list and the way to review it', async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(WAITING)),
        http.get('/v1/portal/me', () => HttpResponse.json(SUPER_ADMIN)),
      )
      renderWithProviders(<VmProfilesPage />)

      const notice = await screen.findByRole('status', { name: 'Browser is waiting for a super admin' })
      expect(notice).toHaveTextContent('Waiting for a super admin')
      expect(notice).toHaveTextContent('2 privileged changes')
      expect(notice).toHaveTextContent('/etc/ssl/private/ssl-cert-snakeoil.key')
      expect(notice).toHaveTextContent('/etc/profile.d/corp.sh')
      expect(within(notice).getByRole('link', { name: 'Review and approve' })).toHaveAttribute('href', '/cloud-workspaces/profiles/p-browser')
    })

    test('an org admin sees the notice without the link', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(WAITING)))
      renderWithProviders(<VmProfilesPage />)

      const notice = await screen.findByRole('status', { name: 'Browser is waiting for a super admin' })
      expect(notice).toHaveTextContent('Waiting for a super admin')
      expect(within(notice).queryByRole('link')).not.toBeInTheDocument()
    })

    test('no notice once the paths are approved, or after a ready build', async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
          HttpResponse.json({
            ...OVERVIEW,
            profiles: [
              { ...STANDARD, last_build: { ...REFUSED_BUILD, state: 'ready', refused: null } },
              { ...BROWSER, last_build: { ...REFUSED_BUILD, awaiting_approval: [] } },
            ],
          }),
        ),
      )
      renderWithProviders(<VmProfilesPage />)

      expect(await screen.findByRole('link', { name: 'Browser' })).toBeInTheDocument()
      expect(screen.queryByText('Waiting for a super admin')).not.toBeInTheDocument()
    })

    test('the shortened list names how many more', async () => {
      const many = [1, 2, 3, 4].map((n) => ({ path: `/etc/profile.d/${n}.sh`, package: null }))
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
          HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: { ...REFUSED_BUILD, needs_privileged: many, awaiting_approval: many } }] }),
        ),
      )
      renderWithProviders(<VmProfilesPage />)

      const notice = await screen.findByRole('status', { name: 'Browser is waiting for a super admin' })
      expect(notice).toHaveTextContent('/etc/profile.d/2.sh')
      expect(notice).not.toHaveTextContent('/etc/profile.d/3.sh')
      expect(notice).toHaveTextContent('and 2 more')
    })
  })
})
