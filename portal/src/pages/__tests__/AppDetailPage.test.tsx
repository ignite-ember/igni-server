/**
 * One app, in sections: its group, its own extension switches and cloud
 * workspace profile (saved as they change, with "Saved") — the group's,
 * read-only, while it is in one — background access, keys, a legal hold
 * and discarding it — each consequential one behind a confirm.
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

function page() {
  return renderWithProviders(
    <Routes>
      <Route path="/apps/:appId" element={<AppDetailPage />} />
      <Route path="/apps" element={<p>The apps</p>} />
    </Routes>,
    { route: '/apps/app-1' },
  )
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

    page()
    await userEvent.click(await screen.findByRole('switch', { name: 'CodeIndex' }))

    await expect.poll(() => switched).toEqual({ enabled: true })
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

    page()
    const select = await screen.findByRole('combobox', { name: 'Cloud workspace profile' })
    await offered('Browser')
    await chooseOption(select, 'p-browser')

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('in a group, it shows the group\'s extensions and profile read-only, linking to the group', async () => {
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json({ ...BOT, vm_profile_id: 'p-browser', group_id: 'g-legal', group_name: 'Legal' })),
      http.get('/v1/portal/apps/app-1/extensions', () =>
        HttpResponse.json({
          extensions: [{ extension_id: 'igni.artifacts', name: 'Artifacts', description: '', service_url: 'https://a', enabled: true }],
        }),
      ),
      http.get('/v1/portal/groups/g-legal/extensions', () =>
        HttpResponse.json({
          extensions: [{ extension_id: 'igni.codeindex', name: 'CodeIndex', description: '', service_url: 'https://c', enabled: true }],
        }),
      ),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
    )

    page()

    const codeIndex = await screen.findByRole('switch', { name: 'CodeIndex' })
    expect(codeIndex).toBeChecked()
    expect(codeIndex).toBeDisabled()
    expect(screen.queryByRole('switch', { name: 'Artifacts' })).not.toBeInTheDocument()
    const profile = screen.getByRole('combobox', { name: 'Cloud workspace profile' })
    expect(profile).toBeDisabled()
    // The group has no profile of its own: the app gets the org default, not its own Browser.
    expect(profile).toHaveTextContent('Org default (Standard)')
    for (const link of screen.getAllByRole('link', { name: 'Legal' })) expect(link).toHaveAttribute('href', '/groups/g-legal')
    expect(screen.getAllByRole('link', { name: 'Legal' })).toHaveLength(2)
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

    page()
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
    await userEvent.click(await screen.findByRole('button', { name: 'Discard app' }))
    expect(await screen.findByText(/its cloud workspace can never be woken again/)).toBeInTheDocument()
    expect(screen.getByText(/Its place under your licence is freed at once/)).toBeInTheDocument()
    expect(sent).toBeNull()
    await userEvent.click(screen.getAllByRole('button', { name: 'Discard app' }).at(-1)!)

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

    page()
    await userEvent.click(await screen.findByRole('button', { name: 'Discard app' }))
    await userEvent.click(await screen.findByRole('checkbox', { name: /Start a fresh app with the same name, key and settings/ }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Discard app' }).at(-1)!)

    await expect.poll(() => sent).toEqual({ start_fresh: true })
    expect(await screen.findByRole('heading', { level: 1, name: 'Fresh bot' })).toBeInTheDocument()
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
    page()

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
    page()

    await offered('Browser')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')

    expect(await screen.findByText('Not changed')).toBeInTheDocument()
    expect(screen.getByText('That profile is gone.')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })
})

describe("the app's secrets", () => {
  test("lists the app's own by name and adds one to the app", async () => {
    let sent: { name: string; body: unknown } | null = null
    server.use(
      http.get('/v1/portal/apps/app-1', () => HttpResponse.json(BOT)),
      http.get('/v1/portal/apps/app-1/extensions', () => HttpResponse.json({ extensions: [] })),
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(OVERVIEW)),
      http.get('/v1/portal/apps/app-1/secrets', () =>
        HttpResponse.json({ secrets: [{ name: 'STRIPE_KEY', updated_at: '2026-10-26T10:00:00Z', updated_by: null }] }),
      ),
      http.put('/v1/portal/apps/app-1/secrets/:name', async ({ request, params }) => {
        sent = { name: String(params.name), body: await request.json() }
        return HttpResponse.json({ name: 'NEW_KEY', updated_at: '2026-10-26T10:00:00Z', updated_by: 'alex@ember.sh' }, { status: 201 })
      }),
    )

    page()
    const section = (await screen.findByRole('heading', { name: 'Secrets' })).closest('section')!
    expect(await within(section).findByText('STRIPE_KEY')).toBeInTheDocument()
    expect(section).toHaveTextContent("Agents in this app's workspaces get these as environment variables")
    await userEvent.click(within(section).getByRole('button', { name: 'Add secret' }))
    const dialog = screen.getByRole('dialog', { name: 'Add secret' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'NEW_KEY')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'v')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => sent).toEqual({ name: 'NEW_KEY', body: { value: 'v' } })
  })
})
