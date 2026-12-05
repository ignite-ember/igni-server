/**
 * Who gets which cloud workspace profile, the Cloud workspaces tab of its
 * own, read-only: each group's profile with its people, and each app's —
 * from its group while it is in one. Nothing is changed here: each chip
 * links to the one place it is, a group's page or an app's Cloud tab. Only
 * another organisation's, whose pages a super admin cannot open, keeps
 * its pickers.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { chooseOption } from '../../test/chooseOption'
import { OVERVIEW } from '../../test/fixtures/vmProfiles'
import type { GroupMode, VmProfilesOverview } from '../../types'
import { VmProfileAssignmentsPage } from '../VmProfileAssignmentsPage'

const FRAME = { title: 'Cloud workspaces', tabs: null }

/** Legal on Browser with three people, Support on the default, and two apps: one in Legal, one in no group. */
const ASSIGNED: VmProfilesOverview = {
  ...OVERVIEW,
  groups: [
    { id: 'g-legal', name: 'Legal', vm_profile_id: 'p-browser', member_count: 3 },
    { id: 'g-support', name: 'Support', vm_profile_id: null, member_count: 1 },
  ],
  apps: [
    // Its own profile is the default; in Legal, it gets Legal's Browser.
    { id: 'a-triage', name: 'Triage bot', vm_profile_id: null, group_id: 'g-legal' },
    { id: 'a-review', name: 'Review bot', vm_profile_id: null, group_id: null },
  ],
}

function serve(overview: VmProfilesOverview = ASSIGNED) {
  server.use(http.get('/v1/portal/orgs/:orgId/vm-profiles', () => HttpResponse.json(overview)))
}

function renderTab(route = '/cloud-workspaces?tab=assignments') {
  return renderWithProviders(<VmProfileAssignmentsPage frame={FRAME} />, { route })
}

describe('VmProfileAssignmentsPage', () => {
  test('says the rule once, at the top, with where each is changed', async () => {
    serve()
    renderTab()

    await screen.findByRole('region', { name: 'Groups' })
    expect(
      screen.getAllByText(
        "A person gets their group's profile. An app in a group gets its group's; an app in no group has its own. Change a group's on the group, and an app's own on the app.",
      ),
    ).toHaveLength(1)
  })

  test('has no pickers at all: it is an overview', async () => {
    serve()
    renderTab()

    await screen.findByRole('region', { name: 'Apps' })
    expect(screen.queryAllByRole('combobox')).toHaveLength(0)
  })

  test("lists each group with its people and its profile, linking to the group's page where it is changed", async () => {
    serve()
    renderTab()

    const groups = await screen.findByRole('region', { name: 'Groups' })
    expect(within(groups).getByText('3 people')).toBeInTheDocument()
    expect(within(groups).getByText('1 person')).toBeInTheDocument()
    const legal = within(groups).getByRole('link', { name: 'Cloud workspace profile: Browser. Change it on the Legal group' })
    expect(legal).toHaveAttribute('href', '/groups/g-legal')
    expect(legal).toHaveTextContent('Browser')
    expect(
      within(groups).getByRole('link', { name: 'Cloud workspace profile: Org default (Standard). Change it on the Support group' }),
    ).toHaveAttribute('href', '/groups/g-support')
  })

  test("an app in a group shows its group's profile, from the group, linking to the group", async () => {
    serve()
    renderTab()

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).getByText('From Legal')).toBeInTheDocument()
    // Legal's Browser, not its own org default.
    expect(
      within(apps).getByRole('link', { name: 'Cloud workspace profile: Browser, from Legal. Change it on the Legal group' }),
    ).toHaveAttribute('href', '/groups/g-legal')
  })

  test("an app in no group shows its own, linking to the app's Cloud tab", async () => {
    serve()
    renderTab()

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).getByText('In no group: its own profile')).toBeInTheDocument()
    expect(
      within(apps).getByRole('link', { name: "Cloud workspace profile: Org default (Standard). Change it on Review bot's Cloud tab" }),
    ).toHaveAttribute('href', '/apps/a-review?tab=cloud')
  })

  test('a group whose people run igni only on their computers, with no apps, says it gets none and links nowhere', async () => {
    serve()
    const mode = (id: string, m: GroupMode) => ({ id, org_id: 'demo-org-001', name: id, mode: m, member_count: 1, entry_count: 0 })
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({ groups: [mode('g-legal', 'local'), mode('g-support', 'local')], total: 2 }),
      ),
    )
    renderTab()

    const groups = await screen.findByRole('region', { name: 'Groups' })
    // Support has no app in it: its profile reaches nobody.
    expect(await within(groups).findByText('None: igni runs on their computers')).toBeInTheDocument()
    expect(within(groups).queryByRole('link', { name: /Support group/ })).not.toBeInTheDocument()
    // Legal has Triage bot in it, which still gets Legal's profile.
    expect(within(groups).getByRole('link', { name: /Change it on the Legal group/ })).toBeInTheDocument()
  })

  test("another organisation's groups and apps keep their pickers, since their pages are not this admin's", async () => {
    let assigned: unknown = null
    serve()
    server.use(
      http.get('/v1/portal/orgs/other-org/vm-profiles', () => HttpResponse.json(ASSIGNED)),
      http.put('/v1/portal/orgs/other-org/groups/g-support/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderTab('/cloud-workspaces?tab=assignments&org=other-org')

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).getByText('From Legal')).toBeInTheDocument()
    expect(within(apps).queryByRole('link')).not.toBeInTheDocument()
    expect(within(apps).getByRole('combobox', { name: 'Profile of Review bot' })).toBeInTheDocument()
    // The rule, but not "change it on the group": that page is not theirs.
    expect(screen.queryByText(/Change a group's on the group/)).not.toBeInTheDocument()

    await chooseOption(screen.getByRole('combobox', { name: 'Profile of Support' }), 'p-browser')
    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
  })

  test('says when there are no groups or apps yet', async () => {
    serve({ ...OVERVIEW, groups: [], apps: [] })
    renderTab()

    expect(await screen.findByText('No groups yet.')).toBeInTheDocument()
    expect(screen.getByText('No apps yet.')).toBeInTheDocument()
  })

  test("shows the server's refusal for somebody who is not an admin", async () => {
    server.use(
      http.get('/v1/portal/orgs/:orgId/vm-profiles', () =>
        HttpResponse.json({ detail: 'Only an admin of this organisation, or a super admin' }, { status: 403 }),
      ),
    )
    renderTab()

    expect(await screen.findByText('Only an admin of this organisation, or a super admin')).toBeInTheDocument()
  })
})
