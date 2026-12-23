/**
 * One app, in tabs like a group's (kept in `?tab=`): General (at a glance,
 * its group, a legal hold), Cloud (its workspace profile, background
 * access), Extensions (its own switches, or its group's read-only while it
 * is in one), Identity (its key) and an admin's Secrets; discarding it is in
 * the actions menu. Settings save as they change, with "Saved"; each
 * consequential one is behind a confirm.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { AppDetailPage } from '../AppDetailPage'
import { OVERVIEW } from '../../test/fixtures/vmProfiles'
import { chooseOption, offered } from '../../test/chooseOption'
import type { OrgApp } from '../../types'

const BOT = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'Review bot',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  group_id: null,
  group_name: null,
  created_at: '2026-10-26T10:00:00Z',
}

function page(route = '/apps/app-1') {
  return renderWithProviders(
    <Routes>
      <Route path="/apps/:appId" element={<AppDetailPage />} />
      <Route path="/apps" element={<p>The apps</p>} />
    </Routes>,
    { route },
  )
}

/** Opens the page's actions menu and picks Discard app. */
async function openDiscard() {
  await userEvent.click(await screen.findByRole('button', { name: 'Actions for Review bot' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Discard app' }))
}

describe('AppDetailPage', () => {
  test('switches an extension on for the app', async () => {
    let switched: unknown = null
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () =>
        HttpResponse.json({
          extensions: [
            { extension_id: 'igni.codeindex', name: 'CodeIndex', description: '', service_url: 'https://c', enabled: false },
          ],
        }),
      ),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.put('/v1/portal/apps/app-1/extensions/igni.codeindex', async ({ request }) => {
        switched = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )

    page('/apps/app-1?tab=extensions')
    await userEvent.click(await screen.findByRole('switch', { name: 'CodeIndex' }))

    await expect.poll(() => switched).toEqual({ enabled: true })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('gives the app a VM profile', async () => {
    let assigned: unknown = null
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.put('/v1/portal/orgs/demo-org-001/apps/app-1/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )

    page('/apps/app-1?tab=cloud')
    const select = await screen.findByRole('combobox', { name: 'Cloud workspace profile' })
    await offered('Browser')
    await chooseOption(select, 'p-browser')

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('giving the app a profile with internet asks first, as Assignments does', async () => {
    let assigned: unknown = null
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: [OVERVIEW.profiles[0], { ...OVERVIEW.profiles[1], internet: true }] }),
      ),
      http.put('/v1/portal/orgs/demo-org-001/apps/app-1/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )

    page('/apps/app-1?tab=cloud')
    await offered('Browser')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')
    const dialog = await screen.findByRole('alertdialog', { name: 'Give Review bot internet access?' })
    expect(assigned).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give internet access' }))

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
  })

  test("giving the app a profile with a terminal asks first, and the row says what its users may open", async () => {
    let assigned: unknown = null
    let own: string | null = null
    const profiles = [{ ...OVERVIEW.profiles[0], terminal: true }, { ...OVERVIEW.profiles[1], terminal: true, files: false }]
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ ...BOT, vm_profile_id: own })),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, profiles })),
      http.put('/v1/portal/orgs/demo-org-001/apps/app-1/vm-profile', async ({ request }) => {
        assigned = await request.json()
        own = 'p-browser'
        return new HttpResponse(null, { status: 204 })
      }),
    )

    page('/apps/app-1?tab=cloud')
    await offered('Browser')
    // The org default opens a terminal for people, never for an app that only falls back to it.
    expect(screen.getByText(/Its users: terminal off, files on\./)).toBeInTheDocument()
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')
    const dialog = await screen.findByRole('alertdialog', { name: 'Give Review bot a terminal?' })
    expect(dialog).toHaveTextContent('Its users can open a terminal there and run any command.')
    expect(dialog).not.toHaveTextContent('internet')
    expect(assigned).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give a terminal' }))

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText(/Its users: terminal on, files off\./)).toBeInTheDocument()
  })

  test("in a group whose profile has a terminal, the app's users have none", async () => {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ ...BOT, vm_profile_id: 'p-browser', group_id: 'g-legal', group_name: 'Legal' })),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
        HttpResponse.json({ ...OVERVIEW, profiles: OVERVIEW.profiles.map((p) => ({ ...p, terminal: true })) }),
      ),
    )

    page('/apps/app-1?tab=cloud')

    expect(await screen.findByText(/Its users: terminal off, files on\./)).toBeInTheDocument()
  })

  test('in a group, it shows the group\'s extensions and profile read-only, linking to the group', async () => {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ ...BOT, vm_profile_id: 'p-browser', group_id: 'g-legal', group_name: 'Legal' })),
      http.get('/v1/portal/apps/app-1/extensions', () =>
        HttpResponse.json({
          extensions: [{ extension_id: 'igni.docchain', name: 'DocChain', description: '', service_url: 'https://a', enabled: true }],
        }),
      ),
      http.get('/v1/portal/groups/g-legal/extensions', () =>
        HttpResponse.json({
          extensions: [{ extension_id: 'igni.codeindex', name: 'CodeIndex', description: '', service_url: 'https://c', enabled: true }],
        }),
      ),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    )

    const { unmount } = page('/apps/app-1?tab=extensions')

    const codeIndex = await screen.findByRole('switch', { name: 'CodeIndex' })
    expect(codeIndex).toBeChecked()
    expect(codeIndex).toBeDisabled()
    expect(screen.queryByRole('switch', { name: 'DocChain' })).not.toBeInTheDocument()
    expect(screen.getByText('On for Legal')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/groups/g-legal')
    unmount()

    page('/apps/app-1?tab=cloud')
    // The group has no profile of its own: the app gets the org default, not its own Browser.
    expect(await screen.findByLabelText('Cloud workspace profile: Org default (Standard), from Legal')).toBeInTheDocument()
    // Read-only: no picker at all, not a disabled one.
    expect(screen.queryByRole('combobox', { name: 'Cloud workspace profile' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/groups/g-legal')
  })

  test('puts the app in a group', async () => {
    let sent: unknown = null
    common()
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          groups: [
            {
              id: 'g-legal',
              org_id: 'demo-org-001',
              name: 'Legal',
              description: null,
              default_model: null,
              theme: null,
              is_default: false,
              mode: 'cloud',
              created_by_user_id: 'u',
              created_at: '2026-10-26T10:00:00Z',
              updated_at: '2026-10-26T10:00:00Z',
              member_count: 0,
              entry_count: 0,
            },
          ],
          total: 1,
        }),
      ),
      http.patch('/v1/portal/apps/app-1', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ ...BOT, group_id: 'g-legal', group_name: 'Legal' })
      }),
    )

    page()
    await offered('Legal')
    await chooseOption(screen.getByRole('combobox', { name: 'Group' }), 'g-legal')

    await expect.poll(() => sent).toEqual({ group_id: 'g-legal' })
  })

  test('enables the cloud for the app without showing its credential', async () => {
    let issued = false
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.post('/v1/portal/apps/app-1/vm-credential', () => {
        issued = true
        return HttpResponse.json({ credential_id: 'f1', awaiting_pickup: true }, { status: 201 })
      }),
    )

    page('/apps/app-1?tab=cloud')
    await userEvent.click(await screen.findByRole('button', { name: /Enable cloud/ }))
    // Issuing again stops the old access, so it asks first and names the app.
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent("Review bot's cloud workspace gets new access of its own")
    expect(issued).toBe(false)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Issue access' }))

    await expect.poll(() => issued).toBe(true)
    expect(await screen.findByText(/nobody sees it/)).toBeInTheDocument()
  })

  function common() {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    )
  }

  test('discards the app only after the confirm, saying what goes and what is freed', async () => {
    let sent: unknown = null
    common()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () => HttpResponse.json({ holds: [], apps: [] })),
      http.post('/v1/portal/apps/app-1/discard', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ discarded: { state: 'erasing' }, fresh_app: null })
      }),
    )

    page()
    await openDiscard()
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/its cloud workspace can never be woken again/)
    expect(dialog).toHaveTextContent(/Its place under your licence is freed at once/)
    expect(sent).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard app' }))

    await expect.poll(() => sent).toEqual({ start_fresh: false })
  })

  test('discards and starts a fresh app, opening it', async () => {
    let sent: unknown = null
    common()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () => HttpResponse.json({ holds: [], apps: [] })),
      http.post('/v1/portal/apps/app-1/discard', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ discarded: { state: 'erasing' }, fresh_app: { ...BOT, app_id: 'app-2', client_id: 'app-2' } })
      }),
      http.get('/v1/portal/apps/app-2', () => HttpResponse.json({ ...BOT, app_id: 'app-2', client_id: 'app-2', name: 'Fresh bot' })),
      http.get('/v1/portal/apps/app-2/extensions', () => HttpResponse.json({ extensions: [] })),
    )

    page('/apps/app-1?tab=identity')
    await openDiscard()
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Start a fresh app with the same name, key and settings/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Discard app' }))

    await expect.poll(() => sent).toEqual({ start_fresh: true })
    expect(await screen.findByRole('heading', { level: 1, name: 'Fresh bot' })).toBeInTheDocument()
    // The fresh app opens on its General tab.
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  })

  test('places a legal hold on the app and releases it', async () => {
    let placed: unknown = null
    let released = false
    let held = false
    common()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () =>
        HttpResponse.json({
          holds: [],
          apps: held
            ? [{ org_id: 'demo-org-001', app_id: 'app-1', reason: 'Litigation', placed_by_user_id: 'u', placed_at: '2026-11-01T10:00:00Z' }]
            : [],
        }),
      ),
      http.put('/v1/portal/orgs/demo-org-001/legal-holds/apps/app-1', async ({ request }) => {
        placed = await request.json()
        held = true
        return HttpResponse.json({ org_id: 'demo-org-001', app_id: 'app-1', reason: 'Litigation', placed_by_user_id: 'u', placed_at: '2026-11-01T10:00:00Z' })
      }),
      http.delete('/v1/portal/orgs/demo-org-001/legal-holds/apps/app-1', () => {
        released = true
        held = false
        return new HttpResponse(null, { status: 204 })
      }),
    )

    page()
    await userEvent.type(await screen.findByRole('textbox', { name: /Reason for a legal hold/ }), 'Litigation')
    await userEvent.click(screen.getByRole('button', { name: 'Place legal hold' }))
    await expect.poll(() => placed).toEqual({ reason: 'Litigation' })
    await userEvent.click(await screen.findByRole('button', { name: 'Release legal hold' }))
    expect(released).toBe(false)
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent("Review bot's data can be erased again")
    await userEvent.click(within(dialog).getByRole('button', { name: 'Release legal hold' }))

    await expect.poll(() => released).toBe(true)
  })

  test('says so when the app is not there', async () => {
    server.use(http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ detail: 'App not found' }, { status: 404 })))

    page()

    expect(await screen.findByRole('heading', { level: 1, name: 'App not found' })).toBeInTheDocument()
  })

  test('replacing the key asks first, and a private key is refused before anything is sent', async () => {
    let sent: unknown = null
    common()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () => HttpResponse.json({ holds: [], apps: [] })),
      http.put('/v1/portal/apps/app-1/keys', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(BOT)
      }),
    )
    const user = userEvent.setup()
    page('/apps/app-1?tab=identity')

    const box = await screen.findByRole('textbox', { name: 'Replace keys' })
    await user.click(box)
    await user.paste('{"kty": "RSA", "d": "secret"}')
    await user.click(screen.getByRole('button', { name: 'Replace keys' }))
    expect(await screen.findByText(/private key/)).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    await user.clear(box)
    await user.click(box)
    await user.paste('{"kty": "RSA", "n": "abc", "e": "AQAB"}')
    await user.click(screen.getByRole('button', { name: 'Replace keys' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Review bot stops getting tokens with its old key at once.')
    expect(sent).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Replace keys' }))
    await expect.poll(() => sent).toEqual({ jwks: { keys: [{ kty: 'RSA', n: 'abc', e: 'AQAB' }] } })
    expect(await screen.findByText(/The old key no longer gets tokens/)).toBeInTheDocument()
  })

  test("a refused change says why in the page's one error banner", async () => {
    common()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () => HttpResponse.json({ holds: [], apps: [] })),
      http.put('/v1/portal/orgs/demo-org-001/apps/app-1/vm-profile', () => HttpResponse.json({ detail: 'That profile is gone.' }, { status: 409 })),
    )
    page('/apps/app-1?tab=cloud')

    await offered('Browser')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')

    expect(await screen.findByText('Not changed')).toBeInTheDocument()
    expect(screen.getByText('That profile is gone.')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()

    // The refusal belongs to the Cloud tab: General does not carry it.
    await userEvent.click(screen.getByRole('link', { name: 'General' }))
    expect(await screen.findByRole('heading', { name: 'At a glance' })).toBeInTheDocument()
    expect(screen.queryByText('Not changed')).not.toBeInTheDocument()
  })
})

describe("the app's secrets", () => {
  test("lists the app's own by name, with the way to add one to the app", async () => {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.get('/v1/portal/apps/app-1/secrets', () =>
        HttpResponse.json({ secrets: [{ name: 'STRIPE_KEY', updated_at: '2026-10-26T10:00:00Z', updated_by: null }] }),
      ),
    )

    page('/apps/app-1?tab=secrets')
    const section = (await screen.findByRole('heading', { name: 'Secrets' })).closest('section')!
    expect(await within(section).findByText('STRIPE_KEY')).toBeInTheDocument()
    expect(section).toHaveTextContent("Agents in this app's workspaces get these as environment variables")
    // Adding one is a page under the app (SecretPage.test.tsx).
    expect(within(section).getByRole('link', { name: 'Add secret' })).toHaveAttribute('href', '/apps/app-1/secrets/new')
  })
})

describe("the app's tabs", () => {
  function app(overrides: Partial<OrgApp> = {}) {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ ...BOT, ...overrides })),
      http.get('/v1/portal/apps/app-1/extensions', () =>
        HttpResponse.json({
          extensions: [
            { extension_id: 'igni.codeindex', name: 'CodeIndex', description: '', service_url: 'https://c', enabled: true },
            { extension_id: 'igni.docchain', name: 'DocChain', description: '', service_url: 'https://a', enabled: false },
          ],
        }),
      ),
      http.get('/v1/portal/apps/app-1/secrets', () => HttpResponse.json({ secrets: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () => HttpResponse.json({ holds: [], apps: [] })),
    )
  }
  const asMember = () =>
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'u-9', email: 'm@ember.sh', role: 'member', org_id: 'demo-org-001' })))

  test('sit beside the title as links to ?tab=, General being the bare page', async () => {
    app()
    page()

    const tabs = await screen.findByRole('navigation', { name: 'App sections' })
    const links = within(tabs).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['General', 'Cloud', 'Extensions', 'Identity', 'Secrets'])
    expect(within(tabs).getByRole('link', { name: 'General' })).toHaveAttribute('href', '/apps/app-1')
    expect(within(tabs).getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
    for (const tab of ['cloud', 'extensions', 'identity', 'secrets']) {
      const link = links.find((l) => l.getAttribute('href') === `/apps/app-1?tab=${tab}`)
      expect(link, tab).toBeDefined()
    }
  })

  test('following a tab opens it and marks it as the current one', async () => {
    app()
    page()

    await userEvent.click(await screen.findByRole('link', { name: 'Identity' }))

    expect(await screen.findByRole('heading', { name: 'Identity' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Identity' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'General' })).not.toHaveAttribute('aria-current')
    expect(screen.queryByRole('heading', { name: 'At a glance' })).not.toBeInTheDocument()
  })

  test('an unknown tab opens General', async () => {
    app()
    page('/apps/app-1?tab=nonsense')

    expect(await screen.findByRole('heading', { name: 'At a glance' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
  })

  test.each([
    ['', ['At a glance', 'Group', 'Legal hold'], ['Cloud workspace', 'Identity', 'Secrets']],
    ['?tab=cloud', ['Cloud workspace'], ['At a glance', 'Group', 'Legal hold', 'Identity', 'Secrets']],
    ['?tab=identity', ['Identity'], ['At a glance', 'Group', 'Legal hold', 'Cloud workspace', 'Secrets']],
    ['?tab=secrets', ['Secrets'], ['At a glance', 'Group', 'Legal hold', 'Cloud workspace', 'Identity']],
  ])('%s holds its own sections and no other', async (query, shown, hidden) => {
    app()
    page(`/apps/app-1${query}`)

    for (const name of shown) expect(await screen.findByRole('heading', { level: 2, name })).toBeInTheDocument()
    for (const name of hidden) expect(screen.queryByRole('heading', { level: 2, name })).not.toBeInTheDocument()
  })

  test('each setting lives on its own tab', async () => {
    app()
    const { unmount } = page()
    expect(await screen.findByRole('combobox', { name: 'Group' })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Reason for a legal hold/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Cloud workspace profile' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'CodeIndex' })).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Modes its users may pick' })).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Replace keys' })).not.toBeInTheDocument()
    unmount()

    const cloud = page('/apps/app-1?tab=cloud')
    expect(await screen.findByRole('combobox', { name: 'Cloud workspace profile' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Enable cloud/ })).toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Group' })).not.toBeInTheDocument()
    cloud.unmount()

    const extensions = page('/apps/app-1?tab=extensions')
    expect(await screen.findByRole('switch', { name: 'CodeIndex' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'DocChain' })).not.toBeChecked()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    extensions.unmount()

    page('/apps/app-1?tab=identity')
    expect(await screen.findByText('thumb-1')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Replace keys' })).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  test('General says at a glance what the app gets, each linked to the tab that changes it', async () => {
    app({ group_id: 'g-legal', group_name: 'Legal' })
    server.use(
      http.get('/v1/portal/groups/g-legal/extensions', () =>
        HttpResponse.json({
          extensions: [{ extension_id: 'igni.codeindex', name: 'CodeIndex', description: '', service_url: 'https://c', enabled: true }],
        }),
      ),
      http.get('/v1/portal/orgs/demo-org-001/legal-holds', () =>
        HttpResponse.json({
          holds: [],
          apps: [{ org_id: 'demo-org-001', app_id: 'app-1', reason: 'Litigation', placed_by_user_id: 'u', placed_at: '2026-11-01T10:00:00Z' }],
        }),
      ),
    )
    page()

    const glance = (await screen.findByRole('heading', { name: 'At a glance' })).closest('section')!
    expect(within(glance).getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/groups/g-legal')
    // In Legal, the app gets the group's profile (none of its own: the org default) and the group's extensions.
    expect(await within(glance).findByRole('link', { name: 'Org default (Standard)' })).toHaveAttribute('href', '/apps/app-1?tab=cloud')
    expect(await within(glance).findByRole('link', { name: '1 extension switched on' })).toHaveAttribute('href', '/apps/app-1?tab=extensions')
    expect(await within(glance).findByText(/Held since/)).toBeInTheDocument()
  })

  test('General names the profile the app has of its own, and says when no extension is on', async () => {
    app({ vm_profile_id: 'p-browser' })
    server.use(http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })))
    page()

    const glance = (await screen.findByRole('heading', { name: 'At a glance' })).closest('section')!
    expect(within(glance).getByText('None: its own setup')).toBeInTheDocument()
    expect(await within(glance).findByRole('link', { name: 'Browser' })).toBeInTheDocument()
    expect(await within(glance).findByRole('link', { name: 'None switched on' })).toBeInTheDocument()
    expect(within(glance).getByText('None')).toBeInTheDocument()
  })

  test('Extensions with none to give points to where the organisation enables them', async () => {
    app()
    server.use(http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })))
    page('/apps/app-1?tab=extensions')

    expect(await screen.findByText('No extensions to give')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open Extensions' })).toHaveAttribute('href', '/extensions')
  })

  test('Secrets are not a tab for anyone but an admin, and asking for them opens General', async () => {
    app()
    asMember()
    page('/apps/app-1?tab=secrets')

    expect(await screen.findByRole('heading', { name: 'At a glance' })).toBeInTheDocument()
    const tabs = screen.getByRole('navigation', { name: 'App sections' })
    expect(within(tabs).queryByRole('link', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(within(tabs).getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('heading', { name: 'Secrets' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for Review bot' })).not.toBeInTheDocument()
  })

  test('discarding is in the actions menu on every tab, not a section of the page', async () => {
    app()
    page('/apps/app-1?tab=cloud')

    expect(await screen.findByRole('button', { name: 'Actions for Review bot' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Discard app' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Discard app' })).not.toBeInTheDocument()
  })
})
