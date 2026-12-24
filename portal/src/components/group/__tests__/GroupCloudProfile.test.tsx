/**
 * A group's cloud workspace profile lives on the group's General tab, the
 * one place it is changed: a setting row like the default model's, saved
 * as it changes, asking before it gives internet access, an admin's to
 * change. It shows wherever it reaches someone — the group's people while
 * igni may run in the cloud for them, or the apps in it — and At a glance
 * names it, linking to the profile.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { chooseOption, offered } from '../../../test/chooseOption'
import { BROWSER, OVERVIEW } from '../../../test/fixtures/vmProfiles'
import { GroupDetailPage } from '../../../pages/GroupDetailPage'
import type { GroupMode, VmProfilesOverview } from '../../../types'

const ENGINEERING = {
  id: 'g-1',
  org_id: 'demo-org-001',
  name: 'Engineering',
  description: null,
  default_model: null,
  theme: null,
  is_default: false,
  mode: 'local_and_cloud' as GroupMode,
  created_by_user_id: 'demo-user-001',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-15T00:00:00Z',
  member_count: 2,
  entry_count: 1,
}

/** Engineering on Browser, with nothing in it but its people. */
const ON_BROWSER: VmProfilesOverview = {
  ...OVERVIEW,
  groups: [{ id: 'g-1', name: 'Engineering', vm_profile_id: 'p-browser', member_count: 2 }],
  apps: [],
}

function serve({ group = {}, overview = ON_BROWSER }: { group?: Partial<typeof ENGINEERING>; overview?: VmProfilesOverview } = {}) {
  let read = 0
  server.use(
    http.get('/v1/portal/groups/:groupId', () => HttpResponse.json({ ...ENGINEERING, ...group })),
    http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => {
      read += 1
      return HttpResponse.json(overview)
    }),
  )
  return { reads: () => read }
}

function asMember() {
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
  )
}

function renderGroup() {
  return renderWithProviders(
    <Routes>
      <Route path="/groups/:id" element={<GroupDetailPage />} />
    </Routes>,
    { route: '/groups/g-1' },
  )
}

/** The At a glance facts as term → value text. */
function glance() {
  const facts = within(screen.getByRole('region', { name: 'At a glance' }))
  return { facts, link: (name: string) => facts.queryByRole('link', { name }) }
}

describe("the group's cloud workspace profile", () => {
  test('is a setting on the General tab, after where igni runs, showing the profile the group has', async () => {
    serve()
    renderGroup()

    const section = await screen.findByRole('region', { name: 'Cloud workspace' })
    const picker = within(section).getByRole('combobox', { name: 'Cloud workspace profile' })
    await waitFor(() => expect(picker).toHaveTextContent('Browser'))
    expect(section).toHaveTextContent("How big each person's cloud workspace is and whether it reaches the internet.")
    // It reads after where igni runs, since it only matters in the cloud.
    const where = screen.getByRole('region', { name: 'Where igni runs' })
    expect(where.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('says what its people may open in it, from the profile they get', async () => {
    const profiles = [{ ...OVERVIEW.profiles[0], terminal: true, files: true }, { ...BROWSER, terminal: false, files: false }]
    serve({ overview: { ...ON_BROWSER, profiles } })
    const { unmount } = renderGroup()
    expect(await screen.findByText(/Its people: terminal off, files off\./)).toBeInTheDocument()
    unmount()

    serve({ overview: { ...ON_BROWSER, profiles, groups: [{ ...ON_BROWSER.groups[0], vm_profile_id: null }] } })
    renderGroup()
    expect(await screen.findByText(/Its people: terminal on, files on\./)).toBeInTheDocument()
  })

  test('At a glance names it, linking to the profile', async () => {
    serve()
    renderGroup()

    await screen.findByRole('region', { name: 'Cloud workspace' })
    await waitFor(() => expect(glance().link('Browser')).toHaveAttribute('href', '/cloud-workspaces/profiles/p-browser'))
    expect(glance().facts.getByText('Cloud workspace')).toBeInTheDocument()
  })

  test('with none of its own, it is the org default, and At a glance links to that profile', async () => {
    serve({ overview: { ...ON_BROWSER, groups: [{ ...ON_BROWSER.groups[0], vm_profile_id: null }] } })
    renderGroup()

    await waitFor(() =>
      expect(glance().link('Org default (Standard)')).toHaveAttribute('href', '/cloud-workspaces/profiles/p-default'),
    )
    expect(screen.getByRole('combobox', { name: 'Cloud workspace profile' })).toHaveTextContent('Org default (Standard)')
  })

  test('choosing one saves it at once, says Saved, and At a glance follows', async () => {
    let assigned: unknown = null
    let overview: VmProfilesOverview = { ...ON_BROWSER, groups: [{ ...ON_BROWSER.groups[0], vm_profile_id: null }] }
    serve()
    server.use(
      http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(overview)),
      http.put('/v1/portal/orgs/demo-org-001/groups/g-1/vm-profile', async ({ request }) => {
        assigned = await request.json()
        overview = { ...overview, groups: [{ ...overview.groups[0], vm_profile_id: 'p-browser' }] }
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderGroup()

    await offered('Browser')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    const section = screen.getByRole('region', { name: 'Cloud workspace' })
    expect(await within(section).findByText('Saved')).toBeInTheDocument()
    expect(within(section).getByRole('combobox', { name: 'Cloud workspace profile' })).toHaveTextContent('Browser')
    expect(glance().link('Browser')).toHaveAttribute('href', '/cloud-workspaces/profiles/p-browser')
  })

  test('giving the group internet access asks first, naming everyone in it, and Cancel sends nothing', async () => {
    let assigned: unknown = null
    serve({
      overview: {
        ...ON_BROWSER,
        profiles: [OVERVIEW.profiles[0], { ...BROWSER, internet: true }],
        groups: [{ ...ON_BROWSER.groups[0], vm_profile_id: null }],
      },
    })
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/groups/g-1/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderGroup()

    await offered('Browser')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')
    let dialog = await screen.findByRole('alertdialog', { name: 'Give Engineering internet access?' })
    expect(dialog).toHaveTextContent('Everyone in Engineering gets a cloud workspace on Browser, which can reach the internet')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(assigned).toBeNull()

    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'p-browser')
    dialog = await screen.findByRole('alertdialog', { name: 'Give Engineering internet access?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give internet access' }))
    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
  })

  test("a refusal is said in the row, in the server's words, and nothing says Saved", async () => {
    serve()
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/groups/g-1/vm-profile', () =>
        HttpResponse.json({ detail: 'No such profile in this organisation' }, { status: 404 }),
      ),
    )
    renderGroup()

    await offered('Org default (Standard)')
    await chooseOption(screen.getByRole('combobox', { name: 'Cloud workspace profile' }), 'Org default (Standard)')

    const section = screen.getByRole('region', { name: 'Cloud workspace' })
    expect(await within(section).findByRole('alert')).toHaveTextContent('No such profile in this organisation')
    expect(within(section).queryByText('Saved')).not.toBeInTheDocument()
  })

  test("is the admin's: a member sees no picker, and the page never asks for the admins' profiles", async () => {
    asMember()
    const { reads } = serve()
    renderGroup()

    await screen.findByRole('region', { name: 'Where igni runs' })
    expect(screen.queryByRole('region', { name: 'Cloud workspace' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: 'Cloud workspace profile' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'At a glance' })).queryByText('Cloud workspace')).not.toBeInTheDocument()
    expect(reads()).toBe(0)
  })

  test('the Default group can be given one too, as where igni runs can', async () => {
    serve({ group: { is_default: true, name: 'Default' }, overview: { ...ON_BROWSER, groups: [{ ...ON_BROWSER.groups[0], name: 'Default' }] } })
    renderGroup()

    const picker = await screen.findByRole('combobox', { name: 'Cloud workspace profile' })
    await waitFor(() => expect(picker).toBeEnabled())
    expect(screen.getByText(/Where igni runs and its cloud workspace profile can still be changed here/)).toBeInTheDocument()
  })

  test('a group whose people run igni only on their computers, with no apps in it, shows none', async () => {
    const { reads } = serve({ group: { mode: 'local' } })
    renderGroup()

    await screen.findByRole('region', { name: 'Where igni runs' })
    await waitFor(() => expect(reads()).toBe(1))
    expect(screen.queryByRole('region', { name: 'Cloud workspace' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'At a glance' })).queryByText('Cloud workspace')).not.toBeInTheDocument()
  })

  test('on their computers only but with an app in it, it shows, saying the app gets it and the people none', async () => {
    serve({
      group: { mode: 'local' },
      overview: { ...ON_BROWSER, apps: [{ id: 'a-1', name: 'Triage bot', vm_profile_id: null, group_id: 'g-1' }] },
    })
    renderGroup()

    const section = await screen.findByRole('region', { name: 'Cloud workspace' })
    expect(section).toHaveTextContent('What the app in this group gets: how big its cloud workspace is and whether it reaches the internet.')
    expect(section).toHaveTextContent('Its people run igni only on their computers, so they get none.')
    expect(within(section).getByRole('combobox', { name: 'Cloud workspace profile' })).toBeInTheDocument()
  })

  test('in the cloud with apps in it, it says the apps get it too', async () => {
    serve({
      overview: {
        ...ON_BROWSER,
        apps: [
          { id: 'a-1', name: 'Triage bot', vm_profile_id: null, group_id: 'g-1' },
          { id: 'a-2', name: 'Review bot', vm_profile_id: null, group_id: 'g-1' },
          { id: 'a-3', name: 'Other bot', vm_profile_id: null, group_id: null },
        ],
      },
    })
    renderGroup()

    expect(await screen.findByText(/The 2 apps in this group get it too\./)).toBeInTheDocument()
  })
})
