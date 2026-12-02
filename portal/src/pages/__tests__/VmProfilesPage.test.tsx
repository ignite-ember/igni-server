/**
 * Cloud workspace profiles: the organisation's profiles as cards, defining
 * one in a dialog (sizes in GB), giving one to a group (saved as it
 * changes), and approving apps' and extensions' setup requests after a
 * confirm that says what runs with admin rights.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { VmProfilesPage } from '../VmProfilesPage'
import { BROWSER, BROWSER_REQUEST, EXTENSION_REQUEST, INTERNET_REQUEST, OVERVIEW, STANDARD } from '../../test/fixtures/vmProfiles'
import { chooseOption } from '../../test/chooseOption'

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

  test('defines a profile with its packages', async () => {
    let sent: Record<string, unknown> | null = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', async ({ request }) => {
        sent = (await request.json()) as Record<string, unknown>
        return HttpResponse.json(BROWSER, { status: 201 })
      }),
    )

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Browser' }))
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Builder')
    await userEvent.type(screen.getByRole('spinbutton', { name: /Expected memory/ }), '1.5')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Builder')
    expect(sent!.expected_memory_mib).toBe(1536)
  })

  test("shows how each profile treats an app's unused VM", async () => {
    server.use(http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)))

    renderWithProviders(<VmProfilesPage />)

    expect(await screen.findByText("An app's workspace is deleted after 30 days unused")).toBeInTheDocument()
    expect(screen.getByText("An app's unused workspace is kept")).toBeInTheDocument()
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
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

    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
    expect(screen.getByText(/This server requires at most 90 days/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: /^Name/ }), 'Forever')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

    await expect.poll(() => sent?.name).toBe('Forever')
    expect(sent!.erase_after_idle_days).toBeNull()
    expect(await screen.findByText(/must have its workspace erased/)).toBeInTheDocument()
  })

  test('gives a group a profile', async () => {
    let assigned: unknown = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.put('/v1/portal/orgs/demo-org-001/groups/g-legal/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )

    renderWithProviders(<VmProfilesPage />)
    await chooseOption(await screen.findByRole('combobox', { name: 'Profile of Legal' }), 'p-browser')
    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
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

  test('giving a group a profile with internet asks first and names who gets it', async () => {
    let assigned: unknown = null
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [OVERVIEW.profiles[0], { ...BROWSER, internet: true }] }),
      ),
      http.put('/v1/portal/orgs/demo-org-001/groups/g-legal/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<VmProfilesPage />)

    await chooseOption(await screen.findByRole('combobox', { name: 'Profile of Legal' }), 'p-browser')
    const dialog = await screen.findByRole('alertdialog', { name: 'Give Legal internet access?' })
    expect(dialog).toHaveTextContent('Everyone in Legal gets a cloud workspace on Browser')
    expect(assigned).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give internet access' }))
    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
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

  test('Save says what is missing instead of sending a nameless profile', async () => {
    let sent = false
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/orgs/demo-org-001/vm-profiles', () => {
        sent = true
        return HttpResponse.json(BROWSER)
      }),
    )
    renderWithProviders(<VmProfilesPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'New profile' }))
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
      renderWithProviders(<VmProfilesPage />)

      expect(await screen.findByLabelText('Browser may make privileged changes')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Edit Browser' }))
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
      renderWithProviders(<VmProfilesPage />)

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Browser' }))
      const section = within(screen.getByRole('region', { name: 'Privileged changes' }))
      await userEvent.type(section.getByRole('textbox', { name: /Add a privileged path/ }), '/etc/profile.d/')
      await userEvent.click(section.getByRole('button', { name: 'Add path' }))
      await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))

      await expect.poll(() => sent?.privileged_paths).toEqual(['/etc/profile.d/', '/etc/ssl/certs/corp-ca.pem'])
    })

    test("the pause in memory is refused above the server's cap and empty sends the default", async () => {
      let sent: Record<string, unknown> | null = null
      serve((b) => (sent = b), false)
      renderWithProviders(<VmProfilesPage />)

      await userEvent.click(await screen.findByRole('button', { name: 'Edit Browser' }))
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
})
