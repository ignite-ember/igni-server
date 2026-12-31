/**
 * Adding a named secret and replacing one's value, on pages under whatever
 * the secret belongs to — a group, an app, a profile, a member, yourself —
 * each with its own breadcrumbs and its own way back. A new one is sealed
 * unless the person says otherwise. The value goes in as
 * a password field and is never shown back.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { SecretPage, type SecretScope } from '../SecretPage'

const TOKEN = { name: 'GITHUB_TOKEN', updated_at: '2026-11-28T12:00:00Z', updated_by: 'ada@acme.com' }

const ROUTES: Record<SecretScope, string> = {
  organisation: '/cloud-workspaces/secrets',
  group: '/groups/:id/secrets',
  app: '/apps/:appId/secrets',
  profile: '/cloud-workspaces/profiles/:id/secrets',
  member: '/team/:userId/secrets',
  mine: '/settings/secrets',
}

function serveOwners() {
  server.use(
    http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ id: 'g-1', name: 'Engineering', member_count: 0, entry_count: 0 })),
    http.get('/v1/portal/apps/:appId', () => HttpResponse.json({ app_id: 'app-1', name: 'Review bot', thumbprint: 't' })),
    http.get('/v1/portal/orgs/:orgId/vm-profiles', ({ params }) =>
      HttpResponse.json({ org_id: params.orgId, caps: {}, quota: {}, default_profile_id: 'p-1', profiles: [{ id: 'p-1', name: 'Standard' }], groups: [] }),
    ),
    http.get('/v1/portal/team', () =>
      HttpResponse.json({ members: [{ id: 'u-2', user_id: 'u-2', email: 'bob@ember.sh', full_name: 'Bob', role: 'member', status: 'active' }], total: 1 }),
    ),
  )
}

/** Renders `scope`'s page at `at`; every secrets collection lists GITHUB_TOKEN, and saving is recorded. */
function renderAt(scope: SecretScope, at: string, answer?: () => Response, list: object = { secrets: [TOKEN] }) {
  const sent: { url: string; body: unknown } = { url: '', body: null }
  serveOwners()
  server.use(
    http.get(/\/v1\/portal\/.*\/secrets$/, () => HttpResponse.json(list)),
    http.get(/\/v1\/portal\/(orgs\/[^/]+\/)?secret-services$/, () =>
      HttpResponse.json({ services: [{ client_id: 'svc-crm', name: 'CRM' }, { client_id: 'svc-erp', name: 'ERP' }] }),
    ),
    http.put(/\/v1\/portal\/.*\/secrets\/[^/]+$/, async ({ request }) => {
      sent.url = new URL(request.url).pathname
      sent.body = await request.json()
      return answer?.() ?? HttpResponse.json({ ...TOKEN, name: 'X' }, { status: 201 })
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path={`${ROUTES[scope]}/new`} element={<SecretPage scope={scope} />} />
      <Route path={`${ROUTES[scope]}/:name`} element={<SecretPage scope={scope} />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: at },
  )
  return sent
}

function crumbs() {
  return within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    .getAllByRole('listitem')
    .map((li) => {
      const link = li.querySelector('a')
      return link ? `${li.textContent} → ${link.getAttribute('href')}` : li.textContent
    })
}

describe('where each page sits', () => {
  test.each<[SecretScope, string, string[], string]>([
    [
      'organisation',
      '/cloud-workspaces/secrets/new?org=o2',
      ['Cloud workspaces → /cloud-workspaces', 'Secrets → /cloud-workspaces?tab=secrets&org=o2', 'Add secret'],
      'Agents in every cloud workspace of the organisation get it',
    ],
    [
      'group',
      '/groups/g-1/secrets/new',
      ['Groups → /groups', 'Engineering → /groups/g-1', 'Secrets → /groups/g-1?tab=secrets', 'Add secret'],
      "Agents in Engineering's workspaces get it",
    ],
    ['app', '/apps/app-1/secrets/new', ['Apps → /apps', 'Review bot → /apps/app-1', 'Secrets → /apps/app-1?tab=secrets', 'Add secret'], "Review bot's workspace gets it"],
    [
      'profile',
      '/cloud-workspaces/profiles/p-1/secrets/new?org=o2',
      [
        'Cloud workspaces → /cloud-workspaces',
        'Profiles → /cloud-workspaces?tab=profiles&org=o2',
        'Standard → /cloud-workspaces/profiles/p-1?org=o2',
        'Secrets → /cloud-workspaces/profiles/p-1?org=o2&tab=secrets',
        'Add secret',
      ],
      'on the Standard profile get it',
    ],
    ['member', '/team/u-2/secrets/new', ['Team → /team', "Bob's secrets → /team/u-2/secrets", 'Add secret'], "Only Bob's own cloud igni's agents get it"],
    ['mine', '/settings/secrets/new', ['Your account → /settings', 'Add secret'], "Only your own cloud igni's agents get it"],
  ])('%s: under its owner, saying who gets it', async (scope, at, expected, who) => {
    renderAt(scope, at)

    expect(await screen.findByLabelText('Value')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Add secret' })).toBeInTheDocument()
    expect(crumbs()).toEqual(expected)
    // Sealed first: who gets a normal one is what the other choice says.
    expect(screen.getByText(/No workspace gets it and nobody can read it/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /^For agents/ })).not.toBeChecked()
    expect(screen.getByText(new RegExp(who))).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('adding a secret', () => {
  test('a name and a value typed into a password field; saving goes back to the secrets, named in a toast', async () => {
    const sent = renderAt('group', '/groups/g-1/secrets/new')

    const value = await screen.findByLabelText('Value')
    expect(value).toHaveAttribute('type', 'password')
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus()
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'NPM_TOKEN')
    await userEvent.type(value, 's3cr3t')
    await userEvent.click(screen.getByRole('radio', { name: /^For agents/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => sent.body).toEqual({ value: 's3cr3t' })
    expect(sent.url).toBe('/v1/portal/groups/g-1/secrets/NPM_TOKEN')
    expect(await screen.findByTestId('where')).toHaveTextContent('/groups/g-1?tab=secrets')
    expect(screen.getByText('Secret added')).toBeInTheDocument()
    expect(screen.queryByText('s3cr3t')).not.toBeInTheDocument()
  })

  test('sealed unless told otherwise, for the services and addresses chosen', async () => {
    const sent = renderAt('group', '/groups/g-1/secrets/new')

    expect(await screen.findByRole('radio', { name: /^Sealed/ })).toBeChecked()
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'CRM_KEY')
    await userEvent.type(screen.getByLabelText('Value'), 's3cr3t')
    await userEvent.click(screen.getByRole('checkbox', { name: 'CRM' }))
    const addresses = screen.getByRole('textbox', { name: 'Addresses it may be used with' })
    await userEvent.type(addresses, 'https://crm.acme.com')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))
    expect(addresses).toHaveAccessibleDescription(/“https:\/\/crm.acme.com” is not a host and a port/)
    expect(sent.body).toBeNull()

    await userEvent.clear(addresses)
    await userEvent.type(addresses, 'crm.acme.com:443{Enter}10.0.0.7:5432')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))
    await expect.poll(() => sent.body).toEqual({
      value: 's3cr3t',
      sealed: true,
      services: ['svc-crm'],
      addresses: [
        { host: 'crm.acme.com', port: 443 },
        { host: '10.0.0.7', port: 5432 },
      ],
    })
    expect(await screen.findByText('CRM_KEY is sealed: only the services you chose can use it.')).toBeInTheDocument()
  })

  test("a service's link fills in all but the value, shown before it is saved", async () => {
    const sent = renderAt('mine', '/settings/secrets/new?name=CRM_KEY&service=svc-crm&service=svc-gone&address=crm.acme.com:443')

    expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue('CRM_KEY')
    expect(screen.getByRole('checkbox', { name: 'CRM' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'ERP' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'svc-gone (not approved)' })).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Addresses it may be used with' })).toHaveValue('crm.acme.com:443')
    expect(sent.body).toBeNull()

    await userEvent.click(screen.getByRole('checkbox', { name: 'svc-gone (not approved)' }))
    await userEvent.type(screen.getByLabelText('Value'), 'mine')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))
    await expect.poll(() => sent.body).toEqual({ value: 'mine', sealed: true, services: ['svc-crm'], addresses: [{ host: 'crm.acme.com', port: 443 }] })
  })

  test('where only sealed ones are taken, there is no other choice', async () => {
    renderAt('app', '/apps/app-1/secrets/new', undefined, { secrets: [], sealed_only: ['group'] })

    expect(await screen.findByText(/New secrets here must be sealed/)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Addresses it may be used with' })).toBeInTheDocument()
  })

  test('a name an environment variable cannot have, one already there, and no value are each said at the field', async () => {
    const sent = renderAt('group', '/groups/g-1/secrets/new')
    const name = await screen.findByRole('textbox', { name: 'Name' })

    await userEvent.type(name, 'github-token')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))
    expect(name).toHaveAccessibleDescription(/Use capital letters, digits and underscores/)
    expect(screen.getByLabelText('Value')).toHaveAccessibleDescription(/Enter the value\./)

    await userEvent.clear(name)
    await userEvent.type(name, 'GITHUB_TOKEN')
    await userEvent.type(screen.getByLabelText('Value'), 'v')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))
    expect(name).toHaveAccessibleDescription(/There is already a secret named GITHUB_TOKEN. Replace its value instead./)
    expect(sent.body).toBeNull()
  })

  test("the server's refusal of a name is said at the name, and the page stays", async () => {
    renderAt('app', '/apps/app-1/secrets/new', () =>
      HttpResponse.json({ detail: 'LD_PRELOAD is reserved for the VM itself and cannot be a secret' }, { status: 422 }),
    )

    await userEvent.type(await screen.findByRole('textbox', { name: 'Name' }), 'LD_PRELOAD')
    await userEvent.type(screen.getByLabelText('Value'), 'v')
    await userEvent.click(screen.getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => screen.getByRole('textbox', { name: 'Name' }).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAccessibleDescription(/LD_PRELOAD is reserved for the VM itself/)
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('Cancel and Escape go back to the secrets', async () => {
    renderAt('member', '/team/u-2/secrets/new')

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/team/u-2/secrets')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByTestId('where')).toHaveTextContent('/team/u-2/secrets')
  })
})

describe('replacing a value', () => {
  test('asks for the value alone, never shows the old one, and keeps a super admin’s organisation on the way back', async () => {
    const sent = renderAt('profile', '/cloud-workspaces/profiles/p-1/secrets/GITHUB_TOKEN?org=o2')

    expect(await screen.findByLabelText('Value')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Replace the value of GITHUB_TOKEN' })).toBeInTheDocument()
    expect(crumbs().at(-1)).toBe('Replace GITHUB_TOKEN')
    expect(screen.queryByRole('textbox', { name: 'Name' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Value')).toHaveValue('')
    expect(screen.getByLabelText('Value')).toHaveFocus()
    await userEvent.type(screen.getByLabelText('Value'), 'rotated')
    await userEvent.click(screen.getByRole('button', { name: 'Replace value' }))

    await expect.poll(() => sent.body).toEqual({ value: 'rotated' })
    expect(sent.url).toBe('/v1/portal/orgs/o2/vm-profiles/p-1/secrets/GITHUB_TOKEN')
    expect(await screen.findByTestId('where')).toHaveTextContent('/cloud-workspaces/profiles/p-1?org=o2&tab=secrets')
    expect(screen.getByText('Value replaced')).toBeInTheDocument()
  })

  test("a sealed one's services and addresses are shown and go with the new value", async () => {
    const sealed = { ...TOKEN, name: 'CRM_KEY', sealed: true, services: ['svc-crm'], addresses: [{ host: '2001:db8::1', port: 443 }] }
    const sent = renderAt('group', '/groups/g-1/secrets/CRM_KEY', undefined, { secrets: [sealed] })

    expect(await screen.findByRole('checkbox', { name: 'CRM' })).toBeChecked()
    expect(screen.getByRole('textbox', { name: 'Addresses it may be used with' })).toHaveValue('[2001:db8::1]:443')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: 'ERP' }))
    await userEvent.type(screen.getByLabelText('Value'), 'rotated')
    await userEvent.click(screen.getByRole('button', { name: 'Replace value' }))

    await expect.poll(() => sent.body).toEqual({
      value: 'rotated',
      sealed: true,
      services: ['svc-crm', 'svc-erp'],
      addresses: [{ host: '2001:db8::1', port: 443 }],
    })
  })

  test('a secret that is not there says so instead of a form', async () => {
    renderAt('mine', '/settings/secrets/GONE_TOKEN')

    expect(await screen.findByText('There is no secret named GONE_TOKEN.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Value')).not.toBeInTheDocument()
  })
})
