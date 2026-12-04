/**
 * A cloud workspace profile's own page, under Cloud workspaces › Profiles:
 * every setting in create and edit mode, two columns on a wide window and
 * one on a narrow one, its last build, and a refused build's privileged
 * changes — approvable by a super admin, waiting for one otherwise.
 */
import { afterEach, describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { VmProfilePage } from '../VmProfilePage'
import { BROWSER, OVERVIEW, REFUSED_BUILD, STANDARD } from '../../test/fixtures/vmProfiles'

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

/** Every media query answers *wide*: the window is wide, or not. */
function windowIs(wide: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('min-width: 1200px') ? wide : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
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
    expect(screen.getByRole('textbox', { name: /apt packages/ })).toHaveValue('chromium')
    const last = within(screen.getByRole('region', { name: 'Last build' }))
    expect(last.getByText('Ready')).toBeInTheDocument()
    expect(last.getByText('node-eu-1')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Refused build' })).not.toBeInTheDocument()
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

  describe('the layout', () => {
    test('a wide window puts size and behaviour beside packages, privileged changes and the last build', async () => {
      windowIs(true)
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

      renderPage('/cloud-workspaces/profiles/p-browser')

      const form = await screen.findByRole('form', { name: 'Profile settings' })
      expect(form).toHaveAttribute('data-layout', 'wide')
      expect(form).toHaveClass('profile-layout--wide')
      const left = within(screen.getByTestId('profile-column-settings'))
      const right = within(screen.getByTestId('profile-column-layer'))
      expect(left.getByRole('region', { name: 'Size' })).toBeInTheDocument()
      expect(left.getByRole('region', { name: 'Behaviour' })).toBeInTheDocument()
      expect(right.getByRole('region', { name: 'Packages' })).toBeInTheDocument()
      expect(right.getByRole('region', { name: 'Privileged changes' })).toBeInTheDocument()
      expect(right.getByRole('region', { name: 'Last build' })).toBeInTheDocument()
    })

    test('a narrow window is one column', async () => {
      windowIs(false)
      server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

      renderPage('/cloud-workspaces/profiles/p-browser')

      const form = await screen.findByRole('form', { name: 'Profile settings' })
      expect(form).toHaveAttribute('data-layout', 'narrow')
      expect(form).not.toHaveClass('profile-layout--wide')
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
      renderPage('/cloud-workspaces/profiles/p-browser')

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
      expect(log).toHaveAttribute('open')
      expect(log).toHaveTextContent('R5: the layer changes privileged paths')
    })

    test('approving sends exactly those paths and lists them on the page', async () => {
      let sent: Record<string, unknown> | null = null
      serve(true, (b) => (sent = b))
      renderPage('/cloud-workspaces/profiles/p-browser')

      await userEvent.click(await screen.findByRole('button', { name: 'Approve these 2 changes' }))

      await expect.poll(() => sent).toEqual({ paths: ['/etc/ssl/private/ssl-cert-snakeoil.key', '/etc/profile.d/corp.sh'] })
      const listed = within(await screen.findByRole('list', { name: 'Privileged paths' }))
      expect(listed.getByText('/etc/ssl/private/ssl-cert-snakeoil.key')).toBeInTheDocument()
      expect(listed.getByText('/etc/profile.d/corp.sh')).toBeInTheDocument()
    })

    test("an org admin sees the same box, waiting for a super admin's approval, without the button", async () => {
      serve(false)
      renderPage('/cloud-workspaces/profiles/p-browser')

      const box = within(await screen.findByRole('region', { name: 'Refused build' }))
      expect(box.getByText("The last build of this profile's layer was refused")).toBeInTheDocument()
      expect(box.getByText("Waiting for a super admin's approval")).toBeInTheDocument()
      expect(box.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
      // The manual box stays a super admin's too.
      expect(screen.queryByRole('textbox', { name: /Add a privileged path/ })).not.toBeInTheDocument()
    })

    test('Not now collapses the box, and the manual path box stays under it', async () => {
      serve(true)
      renderPage('/cloud-workspaces/profiles/p-browser')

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
      renderPage('/cloud-workspaces/profiles/p-browser')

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
    await userEvent.type(screen.getByRole('textbox', { name: /apt packages/ }), 'chromium ffmpeg')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Headless')
    expect(sent!.packages).toEqual({ apt: ['chromium', 'ffmpeg'], pip: [], npm: [] })
    expect(sent!.idle_before_pause_s).toBe(10)
    expect([sent!.memory_mib, sent!.normal_memory_mib, sent!.expected_memory_mib]).toEqual([4096, 1024, null])
    expect(sent).not.toHaveProperty('drop_caches_before_suspend')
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
    expect(screen.getByRole('checkbox', { name: 'Internet access' })).not.toBeChecked()
    expect(screen.getByText(/may send data out/)).toBeInTheDocument()
    expect(screen.queryByText(/This profile grants internet access/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Internet access' }))
    expect(screen.getByText(/This profile grants internet access/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Researcher')
    expect(sent!.internet).toBe(true)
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
      renderPage('/cloud-workspaces/profiles/p-browser')
      await screen.findByRole('textbox', { name: /^Name/ })
      const section = within(screen.getByRole('region', { name: 'Privileged changes' }))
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
      renderPage('/cloud-workspaces/profiles/p-browser')
      await screen.findByRole('textbox', { name: /^Name/ })
      const section = within(screen.getByRole('region', { name: 'Privileged changes' }))
      await userEvent.type(section.getByRole('textbox', { name: /Add a privileged path/ }), '/etc/profile.d/')
      await userEvent.click(section.getByRole('button', { name: 'Add path' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent?.privileged_paths).toEqual(['/etc/profile.d/', '/etc/ssl/certs/corp-ca.pem'])
    })

    test("the pause in memory is refused above the server's cap and empty sends the default", async () => {
      let sent: Record<string, unknown> | null = null
      serve((b) => (sent = b), false)
      renderPage('/cloud-workspaces/profiles/p-browser')
      await screen.findByRole('textbox', { name: /^Name/ })
      const pause = screen.getByRole('spinbutton', { name: /Keep a paused workspace in memory/ })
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
})
