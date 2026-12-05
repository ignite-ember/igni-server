/**
 * Who gets which cloud workspace profile, the Cloud workspaces tab of its
 * own: each group's profile with its people, saved as it changes; an app
 * in no group with its own picker; an app in a group with its group's
 * profile read-only, from the group, and no picker at all.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { chooseOption } from '../../test/chooseOption'
import { BROWSER, OVERVIEW } from '../../test/fixtures/vmProfiles'
import type { VmProfilesOverview } from '../../types'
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
  test('says the rule once, at the top, and lists each group with its people and picker', async () => {
    serve()
    renderTab()

    const groups = await screen.findByRole('region', { name: 'Groups' })
    expect(screen.getAllByText("A person gets their group's profile. An app in a group gets its group's; an app in no group has its own.")).toHaveLength(1)
    expect(within(groups).getByText('3 people')).toBeInTheDocument()
    expect(within(groups).getByText('1 person')).toBeInTheDocument()
    expect(within(groups).getByRole('combobox', { name: 'Profile of Legal' })).toHaveTextContent('Browser')
    expect(within(groups).getByRole('combobox', { name: 'Profile of Support' })).toHaveTextContent('Org default (Standard)')
  })

  test('gives a group a profile, saved as it changes', async () => {
    let assigned: unknown = null
    serve()
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/groups/g-support/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderTab()

    await chooseOption(await screen.findByRole('combobox', { name: 'Profile of Support' }), 'p-browser')

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('giving a group a profile with internet asks first and names who gets it', async () => {
    let assigned: unknown = null
    serve({ ...ASSIGNED, profiles: [OVERVIEW.profiles[0], { ...BROWSER, internet: true }] })
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/groups/g-support/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderTab()

    await chooseOption(await screen.findByRole('combobox', { name: 'Profile of Support' }), 'p-browser')
    const dialog = await screen.findByRole('alertdialog', { name: 'Give Support internet access?' })
    expect(dialog).toHaveTextContent('Everyone in Support gets a cloud workspace on Browser')
    expect(assigned).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Give internet access' }))
    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
  })

  test("an app in a group shows its group's profile read-only, from the group, with no picker", async () => {
    serve()
    renderTab()

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).queryByRole('combobox', { name: 'Profile of Triage bot' })).not.toBeInTheDocument()
    // Legal's Browser, not its own org default.
    expect(within(apps).getByLabelText('Cloud workspace profile: Browser, from Legal')).toHaveTextContent('Browser')
    expect(within(apps).getByRole('link', { name: 'Legal' })).toHaveAttribute('href', '/groups/g-legal')
  })

  test('an app in no group has its own picker, and choosing saves it', async () => {
    let assigned: unknown = null
    serve()
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/apps/a-review/vm-profile', async ({ request }) => {
        assigned = await request.json()
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderTab()

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).getByText('In no group: its own profile')).toBeInTheDocument()
    await chooseOption(within(apps).getByRole('combobox', { name: 'Profile of Review bot' }), 'p-browser')

    await expect.poll(() => assigned).toEqual({ profile_id: 'p-browser' })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test("another organisation's group is named, not linked to this one's group page", async () => {
    serve()
    renderTab('/cloud-workspaces?tab=assignments&org=other-org')

    const apps = await screen.findByRole('region', { name: 'Apps' })
    expect(within(apps).getByText(/From Legal/)).toBeInTheDocument()
    expect(within(apps).queryByRole('link')).not.toBeInTheDocument()
  })

  test('a refusal is said once, in a banner', async () => {
    serve()
    server.use(
      http.put('/v1/portal/orgs/demo-org-001/groups/g-support/vm-profile', () =>
        HttpResponse.json({ detail: 'No such profile in this organisation' }, { status: 404 }),
      ),
    )
    renderTab()

    await chooseOption(await screen.findByRole('combobox', { name: 'Profile of Support' }), 'p-browser')

    expect(await screen.findByText('No such profile in this organisation')).toBeInTheDocument()
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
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
