/**
 * A cloud workspace profile's own page, under Cloud workspaces › Profiles:
 * every setting in create and edit mode, in tabs (General, Behaviour,
 * Packages, Privileged changes, Secrets), its last build, and a refused
 * build's privileged changes — approvable by a super admin, waiting for one
 * otherwise.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { VmProfilePage } from '../VmProfilePage'
import { BROWSER, BUILDING_BUILD, OVERVIEW, REFUSED_BUILD, STANDARD } from '../../test/fixtures/vmProfiles'

const SUPER_ADMIN = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  org_id: 'demo-org-001',
  is_super_admin: true,
}

function renderPage(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/cloud-workspaces/profiles/new" element={<VmProfilePage />} />
      <Route path="/cloud-workspaces/profiles/:id" element={<VmProfilePage />} />
      <Route path="/cloud-workspaces" element={<p>The Profiles tab</p>} />
    </Routes>,
    { route },
  )
}

/** Shows the profile tab whose label starts with *name*. */
async function openTab(name: string) {
  await userEvent.click(await screen.findByRole('link', { name: new RegExp(`^${name}`) }))
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('VmProfilePage', () => {
  test('create mode: an empty profile under Cloud workspaces › Profiles, with no build yet', async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderPage('/cloud-workspaces/profiles/new')

    expect(await screen.findByRole('textbox', { name: /^Name/ })).toHaveValue('')
    expect(screen.getByRole('heading', { level: 1, name: 'New profile' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Cloud workspaces' })).toHaveAttribute('href', '/cloud-workspaces')
    expect(crumbs.getByRole('link', { name: 'Profiles' })).toHaveAttribute('href', '/cloud-workspaces?tab=profiles')
    expect(crumbs.getByText('New profile')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('region', { name: 'Last build' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Refused build' })).not.toBeInTheDocument()
  })

  test("edit mode: the profile's settings, its name in the crumbs, and its last build", async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: { ...REFUSED_BUILD, state: 'ready', refused: null, awaiting_approval: [], reason: null } }] }),
      ),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')

    expect(await screen.findByRole('heading', { level: 1, name: 'Browser' })).toBeInTheDocument()
    expect(within(screen.getByRole('navigation', { name: 'Breadcrumbs' })).getByText('Browser')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('textbox', { name: /^Name/ })).toHaveValue('Browser')
    await openTab('Packages')
    expect(screen.getByRole('textbox', { name: /apt packages/ })).toHaveValue('chromium')
    const last = within(screen.getByRole('region', { name: 'Last build' }))
    expect(last.getByText('Ready')).toBeInTheDocument()
    expect(last.getByText('node-eu-1')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Refused build' })).not.toBeInTheDocument()
  })

  test('a layer build that is running now says so, with when it started and the step', async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: BUILDING_BUILD }] }),
      ),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')

    await openTab('Packages')
    const last = within(screen.getByRole('region', { name: 'Last build' }))
    expect(last.getByText('Building')).toBeInTheDocument()
    expect(last.getByText(/Building now, started/)).toBeInTheDocument()
    expect(last.getByText(/\(apt install\)/)).toBeInTheDocument()
    // A running build is not a failure: no Rebuild is offered while it runs.
    expect(screen.queryByRole('button', { name: 'Rebuild' })).not.toBeInTheDocument()
  })

  test('a profile that is not there says so', async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderPage('/cloud-workspaces/profiles/p-gone')

    expect(await screen.findByText('This profile may have been deleted.')).toBeInTheDocument()
  })

  test('saving goes back to the Profiles tab', async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', () => HttpResponse.json(BROWSER)),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')
    await userEvent.click(await screen.findByRole('button', { name: 'Save profile' }))

    expect(await screen.findByText('The Profiles tab')).toBeInTheDocument()
  })

  describe('the tabs', () => {
    test('General shows the name and size; each other tab shows its own sections', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))
      renderPage('/cloud-workspaces/profiles/p-browser')

      const tabs = within(await screen.findByRole('navigation', { name: 'Profile sections' }))
      expect(tabs.getAllByRole('link').map((l) => l.textContent)).toEqual(['General', 'Behaviour', 'Packages', 'Privileged changes', 'Secrets'])
      expect(tabs.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('region', { name: 'Size' })).toBeVisible()
      expect(screen.queryByRole('region', { name: 'Sleep and clean-up' })).not.toBeInTheDocument()

      await openTab('Behaviour')
      expect(screen.getByRole('region', { name: 'Sleep and clean-up' })).toBeVisible()
      const use = within(screen.getByRole('region', { name: 'What people can use' }))
      expect(use.getAllByRole('checkbox').map((box) => box.closest('label')?.textContent)).toEqual(['Terminal', 'Files', 'Docker in app workspaces'])
      expect(use.getByRole('checkbox', { name: 'Terminal' })).toHaveAccessibleDescription(/only when this profile is chosen on the app's own page/)
      expect(within(screen.getByRole('region', { name: 'Network' })).getByRole('checkbox', { name: 'Internet access' })).toBeVisible()

      await openTab('Packages')
      expect(screen.getByRole('region', { name: 'Packages' })).toBeVisible()
      expect(screen.getByRole('region', { name: 'Last build' })).toBeVisible()
      expect(screen.queryByRole('region', { name: 'Size' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save profile' })).toBeVisible()
    })

    test('an edit on one tab is kept while another is shown, and saved with the rest', async () => {
      let sent: Record<string, unknown> | null = null
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
        http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
          sent = (await request.json()) as Record<string, unknown>
          return HttpResponse.json(BROWSER)
        }),
      )
      renderPage('/cloud-workspaces/profiles/p-browser')
      const name = await screen.findByRole('textbox', { name: /^Name/ })
      await userEvent.clear(name)
      await userEvent.type(name, 'Browser 2')

      await openTab('Behaviour')
      await userEvent.click(screen.getByRole('checkbox', { name: 'Internet access' }))
      await openTab('General')
      expect(screen.getByRole('textbox', { name: /^Name/ })).toHaveValue('Browser 2')
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent?.name).toBe('Browser 2')
      expect(sent!.internet).toBe(!BROWSER.internet)
    })

    test('a problem found on Save shows the tab it is on', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))
      renderPage('/cloud-workspaces/profiles/new?tab=packages')

      await userEvent.click(await screen.findByRole('button', { name: 'Save profile' }))

      expect(await screen.findByText('Give it a name, such as Standard or Data science.')).toBeVisible()
      expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
    })

    test('a refused build counts its waiting changes on the Privileged changes tab', async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
          HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: REFUSED_BUILD }] }),
        ),
      )
      renderPage('/cloud-workspaces/profiles/p-browser')

      expect(await screen.findByRole('link', { name: /^Privileged changes/ })).toHaveTextContent('Privileged changes2')
    })

    test('a new profile has no Secrets tab', async () => {
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))
      renderPage('/cloud-workspaces/profiles/new')

      const tabs = within(await screen.findByRole('navigation', { name: 'Profile sections' }))
      expect(tabs.queryByRole('link', { name: 'Secrets' })).not.toBeInTheDocument()
    })
  })

  describe('a build refused for privileged changes', () => {
    const REFUSED = { ...BROWSER, last_build: REFUSED_BUILD }

    function serve(superAdmin: boolean, onApprove?: (body: Record<string, unknown>) => void) {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, REFUSED] })),
        http.post('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser/approve-build-paths', async ({ request }) => {
          const body = (await request.json()) as Record<string, unknown>
          onApprove?.(body)
          return HttpResponse.json({
            ...REFUSED,
            privileged_paths: body.paths,
            last_build: { ...REFUSED_BUILD, awaiting_approval: [] },
          })
        }),
        ...(superAdmin ? [http.get('/v1/portal/me', () => HttpResponse.json(SUPER_ADMIN))] : []),
      )
    }

    test('a super admin sees the packages, each path with its area and package, when and where, and the build log', async () => {
      serve(true)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')

      const box = within(await screen.findByRole('region', { name: 'Refused build' }))
      expect(box.getByText("The last build of this profile's layer was refused")).toBeInTheDocument()
      expect(box.getByText(/ssl-cert and the setup script change privileged paths/)).toBeInTheDocument()
      const paths = within(box.getByRole('list', { name: 'Paths waiting for approval' })).getAllByRole('listitem')
      expect(paths).toHaveLength(2)
      expect(paths[0]).toHaveTextContent('/etc/ssl/private/ssl-cert-snakeoil.key')
      expect(paths[0]).toHaveTextContent('private keys')
      expect(paths[0]).toHaveTextContent('from ssl-cert')
      expect(paths[1]).toHaveTextContent('/etc/profile.d/corp.sh')
      expect(paths[1]).toHaveTextContent('login shell files')
      expect(paths[1]).toHaveTextContent('made by the setup script')
      expect(box.getByText(/on node-eu-1/)).toBeInTheDocument()
      expect(box.getByRole('button', { name: 'Approve these 2 changes' })).toBeInTheDocument()

      const log = screen.getByText('Build log').closest('details')!
      expect(log).not.toHaveAttribute('open')
      await userEvent.click(box.getByRole('button', { name: 'Read the build log' }))
      // The log is on the Packages tab, which the button shows.
      expect(screen.getByRole('link', { name: 'Packages' })).toHaveAttribute('aria-current', 'page')
      await expect.poll(() => log.hasAttribute('open')).toBe(true)
      expect(log).toBeVisible()
      expect(log).toHaveTextContent('R5: the layer changes privileged paths')
    })

    test('approving sends exactly those paths and lists them on the page', async () => {
      let sent: Record<string, unknown> | null = null
      serve(true, (b) => (sent = b))
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')

      await userEvent.click(await screen.findByRole('button', { name: 'Approve these 2 changes' }))

      await expect.poll(() => sent).toEqual({ paths: ['/etc/ssl/private/ssl-cert-snakeoil.key', '/etc/profile.d/corp.sh'] })
      const listed = within(await screen.findByRole('list', { name: 'Privileged paths' }))
      expect(listed.getByText('/etc/ssl/private/ssl-cert-snakeoil.key')).toBeInTheDocument()
      expect(listed.getByText('/etc/profile.d/corp.sh')).toBeInTheDocument()
    })

    test("an org admin sees the same box, waiting for a super admin's approval, without the button", async () => {
      serve(false)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')

      const box = within(await screen.findByRole('region', { name: 'Refused build' }))
      expect(box.getByText("The last build of this profile's layer was refused")).toBeInTheDocument()
      expect(box.getByText("Waiting for a super admin's approval")).toBeInTheDocument()
      expect(box.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
      // The manual box stays a super admin's too.
      expect(screen.queryByRole('textbox', { name: /Add a privileged path/ })).not.toBeInTheDocument()
    })

    test('Not now collapses the box, and the manual path box stays under it', async () => {
      serve(true)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')

      await userEvent.click(await screen.findByRole('button', { name: 'Not now' }))

      expect(screen.queryByRole('region', { name: 'Refused build' })).not.toBeInTheDocument()
      expect(screen.getByRole('note', { name: 'Waiting privileged changes' })).toHaveTextContent('2 changes to review')
      expect(screen.getByRole('textbox', { name: /Add a privileged path/ })).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Show' }))
      expect(screen.getByRole('region', { name: 'Refused build' })).toBeInTheDocument()
    })

    test('nothing waits once the paths are listed', async () => {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
          HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...REFUSED, last_build: { ...REFUSED_BUILD, awaiting_approval: [] } }] }),
        ),
      )
      renderPage('/cloud-workspaces/profiles/p-browser?tab=packages')

      expect(await screen.findByRole('region', { name: 'Last build' })).toHaveTextContent('Refused')
      expect(screen.queryByRole('region', { name: 'Refused build' })).not.toBeInTheDocument()
    })
  })

  test('defines a profile with its packages', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Headless')
    await openTab('Packages')
    await userEvent.type(screen.getByRole('textbox', { name: /apt packages/ }), 'chromium ffmpeg')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Headless')
    expect(sent!.packages).toEqual({ apt: ['chromium', 'ffmpeg'], pip: [], npm: [] })
    expect(sent!.idle_before_pause_s).toBe(10)
    expect([sent!.memory_mib, sent!.normal_memory_mib, sent!.expected_memory_mib]).toEqual([4096, 1024, null])
    expect(sent).not.toHaveProperty('drop_caches_before_suspend')
  })

  test('with internet, a profile lists the hosts its workspaces may reach, checked as they are typed', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Isora')
    await openTab('Behaviour')
    expect(screen.queryByRole('button', { name: 'Add host' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Internet access' }))
    await userEvent.click(screen.getByRole('button', { name: 'Add host' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Host 1' }), 'https://api.isora.example')
    expect(screen.getByText('Only the host name: no https://, path or :port.')).toBeInTheDocument()

    await userEvent.clear(screen.getByRole('textbox', { name: 'Host 1' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Host 1' }), 'API.Isora.Example')
    await userEvent.click(screen.getByRole('button', { name: 'Add host' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Host 2' }), '*.saltycloud.example')
    const port = screen.getByRole('textbox', { name: 'Add a port to host 2' })
    await userEvent.type(port, '70000{Enter}')
    expect(screen.getByText('A port is a number from 1 to 65535.')).toBeInTheDocument()
    await userEvent.clear(port)
    await userEvent.type(port, '8443{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Add host' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Host 3' }), 'files.partner.example')
    await userEvent.click(screen.getByRole('button', { name: 'Remove port 443 from host 3' }))
    expect(screen.getByText(/the hosts listed below/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Isora')
    expect(sent!.egress_hosts).toEqual([
      { host: 'api.isora.example', ports: [443] },
      { host: '*.saltycloud.example', ports: [443, 8443] },
      { host: 'files.partner.example', ports: [] },
    ])
  })

  test('a host listed twice stops the save on the Behaviour tab', async () => {
    let posted = false
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', () => {
        posted = true
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Dup')
    await openTab('Behaviour')
    await userEvent.click(screen.getByRole('checkbox', { name: 'Internet access' }))
    for (const n of [1, 2]) {
      await userEvent.click(screen.getByRole('button', { name: 'Add host' }))
      await userEvent.type(screen.getByRole('textbox', { name: `Host ${n}` }), n === 1 ? 'a.example.com' : 'A.example.com.')
    }
    await openTab('General')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    expect(await screen.findByText('a.example.com is listed twice.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Behaviour' })).toHaveAttribute('aria-current', 'page')
    expect(posted).toBe(false)
  })

  test('removing a host takes it out of what is saved', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: OVERVIEW.profiles.map((p) => (p.id === 'p-browser' ? { ...p, internet: true, egress_hosts: [{ host: 'a.example', ports: [443] }, { host: 'b.example', ports: [] }] } : p)) }),
      ),
      http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER)
      }),
    )
    renderPage('/cloud-workspaces/profiles/p-browser')
    await screen.findByRole('textbox', { name: /^Name/ })
    await openTab('Behaviour')
    expect(screen.getByRole('textbox', { name: 'Host 1' })).toHaveValue('a.example')
    await userEvent.click(screen.getByRole('button', { name: 'Remove host 1' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.egress_hosts).toEqual([{ host: 'b.example', ports: [] }])
  })

  test('a new profile is internal-only unless internet access is ticked', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Researcher')
    await openTab('Behaviour')
    expect(screen.getByRole('checkbox', { name: 'Internet access' })).not.toBeChecked()
    expect(screen.getByText(/may send data out/)).toBeInTheDocument()
    expect(screen.queryByText(/This profile grants internet access/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Internet access' }))
    expect(screen.getByText(/This profile grants internet access/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Researcher')
    expect(sent!.internet).toBe(true)
  })

  test('a new profile gives app workspaces no Docker unless it is ticked, and warns when it is', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Builds')
    await openTab('Behaviour')
    const docker = screen.getByRole('checkbox', { name: 'Docker in app workspaces' })
    expect(docker).not.toBeChecked()
    expect(screen.queryByText(/root access to it, igni included/)).not.toBeInTheDocument()
    await userEvent.click(docker)
    expect(screen.getByText(/root access to it, igni included/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Builds')
    expect(sent!.docker).toBe(true)
  })

  test('a new profile starts with the terminal off and the files on, and sends what is ticked', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await userEvent.type(await screen.findByRole('textbox', { name: /^Name/ }), 'Support')
    await openTab('Behaviour')
    const terminal = screen.getByRole('checkbox', { name: 'Terminal' })
    const files = screen.getByRole('checkbox', { name: 'Files' })
    expect(terminal).not.toBeChecked()
    expect(files).toBeChecked()
    await userEvent.click(terminal)
    await userEvent.click(files)
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Support')
    expect(sent!.terminal).toBe(true)
    expect(sent!.files).toBe(false)
  })

  test.each([
    { has: { terminal: true, files: false }, sends: { terminal: true, files: false } },
    // A server from before the two fields: files stay open, and nothing turns the terminal on.
    { has: {}, sends: { terminal: false, files: true } },
  ])('editing a profile keeps its terminal and files: $has', async ({ has, sends }) => {
    let sent: Record<string, unknown> | null = null
    const stored = { ...BROWSER, ...has }
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, profiles: [OVERVIEW.profiles[0], stored] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', () => HttpResponse.json(stored)),
      http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(stored)
      }),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')
    await openTab('Behaviour')
    await userEvent.click(await screen.findByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent).toMatchObject(sends)
  })

  test('editing a profile keeps the Docker it has', async () => {
    let sent: Record<string, unknown> | null = null
    const builds = { ...BROWSER, docker: true }
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: OVERVIEW.profiles.map((p) => (p.id === 'p-browser' ? builds : p)) }),
      ),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', () => HttpResponse.json(builds)),
      http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(builds)
      }),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')
    await openTab('Behaviour')
    expect(await screen.findByRole('checkbox', { name: 'Docker in app workspaces' })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.docker).toBe(true)
  })

  test("editing a profile keeps the volume it was given, and can change it", async () => {
    let sent: Record<string, unknown> | null = null
    const sized = { ...BROWSER, volume_gib: 20, volume_max_gib: 80 }
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [OVERVIEW.profiles[0], sized] }),
      ),
      http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(sized)
      }),
    )

    renderPage('/cloud-workspaces/profiles/p-browser')
    await screen.findByRole('textbox', { name: /^Name/ })
    expect(screen.getByRole('spinbutton', { name: /^Disk/ })).toHaveValue(20)
    const largest = screen.getByRole('spinbutton', { name: /Largest disk/ })
    expect(largest).toHaveValue(80)
    await userEvent.clear(largest)
    await userEvent.type(largest, '100')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Browser')
    expect([sent!.volume_gib, sent!.volume_max_gib]).toEqual([20, 100])
  })

  test("a new profile left at the standard volume sends none, so the server's standard applies", async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Plain')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Plain')
    expect(sent).not.toHaveProperty('volume_gib')
    expect(sent).not.toHaveProperty('volume_max_gib')
  })

  test('sends the expected memory when one is given', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Builder')
    await userEvent.type(screen.getByRole('spinbutton', { name: /Expected memory/ }), '1.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Builder')
    expect(sent!.expected_memory_mib).toBe(1536)
  })

  test('erases an app\'s VM after days unused, explaining it is for apps only', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    expect(screen.getByText(/Apps only/)).toBeInTheDocument()
    expect(screen.getByText(/never deleted this way while they are a member/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Quarterly')
    await openTab('Behaviour')
    await userEvent.type(screen.getByRole('spinbutton', { name: /days unused/ }), '30')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Quarterly')
    expect(sent!.erase_after_idle_days).toBe(30)
  })

  test('leaves it empty for never, and says what the platform requires', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, caps: { ...OVERVIEW.caps, max_erase_after_idle_days: 90 } }),
      ),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(
          { detail: 'A VM not woken for 90 days must have its workspace erased on this platform' },
          { status: 400 },
        )
      }),
    )

    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    expect(screen.getByText(/This server requires at most 90 days/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Forever')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Forever')
    expect(sent!.erase_after_idle_days).toBeNull()
    expect(await screen.findByText(/must have its workspace erased/)).toBeInTheDocument()
  })

  test('Save says what is missing instead of sending a nameless profile', async () => {
    let sent = false
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', () => {
        sent = true
        return HttpResponse.json(BROWSER)
      }),
    )
    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('textbox', { name: /^Name/ })
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    expect(screen.getByText(/Give it a name/)).toBeInTheDocument()
    expect(sent).toBe(false)
  })

  describe('privileged changes and the pause in memory', () => {
    const CORP = { ...BROWSER, privileged_paths: ['/etc/ssl/certs/corp-ca.pem'], pause_max_s: 120 }
    const WITH_CORP = { ...OVERVIEW, caps: { ...OVERVIEW.caps, max_pause_s: 600 }, profiles: [STANDARD, CORP] }

    function serve(onPut: (body: Record<string, unknown>) => void, superAdmin: boolean) {
      server.use(
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(WITH_CORP)),
        http.put('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser', async ({ request }) => {
          onPut((await request.json()) as Record<string, unknown>)
          return HttpResponse.json(CORP)
        }),
        ...(superAdmin
          ? [
              http.get('/v1/portal/me', () =>
                HttpResponse.json({ user_id: 'boss', email: 'boss@acmecorp.io', full_name: 'The Boss', created_at: '2026-01-01T00:00:00Z', organizations: [], org_id: 'demo-org-001', is_super_admin: true }),
              ),
            ]
          : []),
      )
    }

    test('an org admin sees the paths and the warning, may remove one and may not add one', async () => {
      let sent: Record<string, unknown> | null = null
      serve((b) => (sent = b), false)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')
      const section = within(await screen.findByRole('region', { name: 'Privileged changes' }))
      expect(section.getByText(/change how every program, shell or trust setting works in every cloud workspace using it/)).toBeInTheDocument()
      expect(section.getByText('/etc/ssl/certs/corp-ca.pem')).toBeInTheDocument()
      expect(section.queryByRole('textbox', { name: /Add a privileged path/ })).not.toBeInTheDocument()
      await userEvent.click(section.getByRole('button', { name: 'Remove /etc/ssl/certs/corp-ca.pem' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent?.privileged_paths).toEqual([])
      expect(sent!.pause_max_s).toBe(120)
    })

    test('a super admin adds a path', async () => {
      let sent: Record<string, unknown> | null = null
      serve((b) => (sent = b), true)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=privileged')
      const section = within(await screen.findByRole('region', { name: 'Privileged changes' }))
      await userEvent.type(section.getByRole('textbox', { name: /Add a privileged path/ }), '/etc/profile.d/')
      await userEvent.click(section.getByRole('button', { name: 'Add path' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent?.privileged_paths).toEqual(['/etc/profile.d/', '/etc/ssl/certs/corp-ca.pem'])
    })

    test("the pause in memory is refused above the server's cap and empty sends the default", async () => {
      let sent: Record<string, unknown> | null = null
      serve((b) => (sent = b), false)
      renderPage('/cloud-workspaces/profiles/p-browser?tab=behaviour')
      const pause = await screen.findByRole('spinbutton', { name: /Keep a paused workspace in memory/ })
      expect(pause).toHaveValue(120)
      await userEvent.clear(pause)
      await userEvent.type(pause, '601')
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
      expect(screen.getByText('This server allows at most 600 seconds.')).toBeInTheDocument()
      expect(sent).toBe(null)
      await userEvent.clear(pause)
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent).not.toBe(null)
      expect(sent!.pause_max_s).toBe(null)
    })
  })

  test("an existing profile shows its secrets; a new one has none to show", async () => {
    let asked: string | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, BROWSER] })),
      http.get('/v1/portal/orgs/:orgId/vm-profiles/:profileId/secrets', ({ params }) => {
        asked = `${params.orgId}/${params.profileId}`
        return HttpResponse.json({ secrets: [{ name: 'PIP_INDEX_TOKEN', updated_at: '2026-01-15T00:00:00Z', updated_by: 'alex@ember.sh' }] })
      }),
    )

    const { unmount } = renderPage('/cloud-workspaces/profiles/p-browser')
    await openTab('Secrets')
    // The settings form stays mounted, out of sight, so unsaved edits survive.
    expect(document.querySelector('form[aria-label="Profile settings"]')).not.toBeVisible()
    const section = (await screen.findByRole('heading', { name: 'Secrets' })).closest('section')!
    expect(await within(section).findByText('PIP_INDEX_TOKEN')).toBeInTheDocument()
    expect(section).toHaveTextContent("Agents in this profile's workspaces get these as environment variables")
    expect(asked).toBe('demo-org-001/p-browser')
    unmount()

    asked = null
    renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('heading', { name: 'New profile' })
    expect(screen.queryByRole('heading', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(asked).toBeNull()
  })
  test('a failed build (not a refused one) offers Rebuild; once asked, the page says so until the next build is reported', async () => {
    const FAILED = {
      ...REFUSED_BUILD,
      refused: null,
      needs_privileged: [],
      awaiting_approval: [],
      dropped: [],
      reason: "E: You don't have enough free space in /var/cache/apt/archives/.",
    }
    let profile = { ...BROWSER, last_build: FAILED, layer_rebuild_at: null as string | null }
    let posted = 0
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, profile] })),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles/p-browser/layer-rebuild', () => {
        posted += 1
        profile = { ...profile, layer_rebuild_at: '2026-12-02T22:00:00Z' }
        return HttpResponse.json(profile, { status: 202 })
      }),
    )

    renderPage('/cloud-workspaces/profiles/p-browser?tab=packages')
    const last = within(await screen.findByRole('region', { name: 'Last build' }))
    expect(last.getByText('Failed')).toBeInTheDocument()
    await userEvent.click(last.getByRole('button', { name: 'Rebuild' }))
    expect(await last.findByText(/Rebuild asked/)).toBeInTheDocument()
    expect(posted).toBe(1)
    expect(last.queryByRole('button', { name: 'Rebuild' })).not.toBeInTheDocument()
  })

  test('a refused or ready build offers no Rebuild', async () => {
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [STANDARD, { ...BROWSER, last_build: REFUSED_BUILD }, { ...STANDARD, id: 'p-ok', name: 'Ok', is_default: false, last_build: { ...REFUSED_BUILD, state: 'ready', refused: null, awaiting_approval: [], reason: null } }] }),
      ),
    )

    const { unmount } = renderPage('/cloud-workspaces/profiles/p-browser?tab=packages')
    const refused = within(await screen.findByRole('region', { name: 'Last build' }))
    expect(refused.getByText('Refused')).toBeInTheDocument()
    expect(refused.queryByRole('button', { name: 'Rebuild' })).not.toBeInTheDocument()
    unmount()
    renderPage('/cloud-workspaces/profiles/p-ok?tab=packages')
    const ready = within(await screen.findByRole('region', { name: 'Last build' }))
    expect(ready.getByText('Ready')).toBeInTheDocument()
    expect(ready.queryByRole('button', { name: 'Rebuild' })).not.toBeInTheDocument()
  })
})
