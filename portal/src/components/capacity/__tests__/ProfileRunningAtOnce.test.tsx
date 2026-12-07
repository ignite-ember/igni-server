/**
 * A profile's page: "Running at once" sits outside the profile's form and
 * saves alone to its own route, never the profile, with the note when people
 * get the profile and the organisation does not count them.
 */
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, test } from 'vitest'

import { VmProfilePage } from '../../../pages/VmProfilePage'
import { profileCapacity } from '../../../test/contract/capacity'
import { BROWSER, OVERVIEW, STANDARD } from '../../../test/fixtures/vmProfiles'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { ProfileCapacity } from '../types'

function serve(capacity: ProfileCapacity, sent: { path: string; body: unknown }[] = [], groups = OVERVIEW.groups) {
  server.use(
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json({ ...OVERVIEW, groups, profiles: [STANDARD, BROWSER] })),
    http.get('/v1/portal/orgs/demo-org-001/vm-profiles/:profileId/capacity', ({ params }) => HttpResponse.json({ ...capacity, profile_id: params.profileId })),
    http.put('/v1/portal/orgs/demo-org-001/vm-profiles/:profileId/capacity', async ({ params, request }) => {
      sent.push({ path: `capacity:${String(params.profileId)}`, body: await request.json() })
      return HttpResponse.json(capacity)
    }),
    http.put('/v1/portal/orgs/demo-org-001/vm-profiles/:profileId', async ({ request }) => {
      sent.push({ path: 'profile', body: await request.json() })
      return HttpResponse.json(STANDARD)
    }),
  )
}

function renderPage(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/cloud-workspaces/profiles/new" element={<VmProfilePage />} />
      <Route path="/cloud-workspaces/profiles/:id" element={<VmProfilePage />} />
    </Routes>,
    { route },
  )
}

describe("a profile's running limit", () => {
  test('its own section, outside the form, saves alone and never saves the profile', async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(profileCapacity(), sent)
    renderPage('/cloud-workspaces/profiles/p-browser')
    const section = await screen.findByRole('region', { name: 'Running at once' })
    expect(section.closest('form')).toBeNull()
    const s = within(section)
    const field = s.getByRole('spinbutton', { name: 'Workspaces with this profile running at once' })
    expect(field).toHaveAttribute('placeholder', 'No limit')
    expect(field).toHaveAttribute('max', '10')
    expect(s.getByText('Workspaces already running keep running.')).toBeInTheDocument()
    await userEvent.type(field, '3')
    await userEvent.tab()
    await expect.poll(() => sent).toEqual([{ path: 'capacity:p-browser', body: { max_running: 3 } }])
    expect(await s.findByText('Saved')).toBeInTheDocument()
  })

  test("above the organisation's limit is refused at the row; a stored one above it is said to be capped", async () => {
    const sent: { path: string; body: unknown }[] = []
    serve(profileCapacity({ own: { max_running: 12 }, capped_by: 'organisation' }), sent)
    renderPage('/cloud-workspaces/profiles/p-browser')
    const s = within(await screen.findByRole('region', { name: 'Running at once' }))
    expect(s.getByTestId('profile-capped')).toHaveTextContent("10, the organisation's limit, applies.")
    const field = s.getByRole('spinbutton', { name: 'Workspaces with this profile running at once' })
    await userEvent.clear(field)
    await userEvent.type(field, '11')
    await userEvent.tab()
    expect(await s.findByRole('alert')).toHaveTextContent("At most 10, the organisation's limit.")
    expect(sent).toEqual([])
  })

  test("people get it and the organisation does not count them: it says so", async () => {
    serve(profileCapacity())
    // Standard is the default, and the Legal group (3 people) has none of its own.
    renderPage('/cloud-workspaces/profiles/p-default')
    const s = within(await screen.findByRole('region', { name: 'Running at once' }))
    expect(s.getByTestId('people-not-counted')).toHaveTextContent("People's workspaces are not counted in this organisation.")
  })

  test('a group with people in it gets a profile that is not the default: the note too', async () => {
    serve(profileCapacity(), [], [{ id: 'g-legal', name: 'Legal', vm_profile_id: 'p-browser', member_count: 3 }])
    renderPage('/cloud-workspaces/profiles/p-browser')
    const s = within(await screen.findByRole('region', { name: 'Running at once' }))
    expect(s.getByTestId('people-not-counted')).toBeInTheDocument()
  })

  test('an empty group does not make a profile one people get', async () => {
    serve(profileCapacity(), [], [{ id: 'g-legal', name: 'Legal', vm_profile_id: 'p-browser', member_count: 0 }])
    renderPage('/cloud-workspaces/profiles/p-browser')
    await screen.findByRole('region', { name: 'Running at once' })
    expect(screen.queryByTestId('people-not-counted')).not.toBeInTheDocument()
  })

  test('no note when people are counted, or nobody gets the profile', async () => {
    serve(profileCapacity({ organisation: { max_running: 10, count_people: true } }))
    const { unmount } = renderPage('/cloud-workspaces/profiles/p-default')
    await screen.findByRole('region', { name: 'Running at once' })
    expect(screen.queryByTestId('people-not-counted')).not.toBeInTheDocument()
    unmount()
    serve(profileCapacity())
    renderPage('/cloud-workspaces/profiles/p-browser')
    await screen.findByRole('region', { name: 'Running at once' })
    expect(screen.queryByTestId('people-not-counted')).not.toBeInTheDocument()
  })

  test('only on General, never on a new profile, and an old Fleet says so', async () => {
    serve(profileCapacity({ enforced: false, supported: false }))
    const { unmount } = renderPage('/cloud-workspaces/profiles/p-browser?tab=packages')
    await screen.findByRole('heading', { level: 1, name: BROWSER.name })
    expect(screen.queryByRole('region', { name: 'Running at once' })).not.toBeInTheDocument()
    unmount()
    const created = renderPage('/cloud-workspaces/profiles/new')
    await screen.findByRole('heading', { level: 1, name: 'New profile' })
    expect(screen.queryByRole('region', { name: 'Running at once' })).not.toBeInTheDocument()
    created.unmount()
    renderPage('/cloud-workspaces/profiles/p-browser')
    const s = within(await screen.findByRole('region', { name: 'Running at once' }))
    expect(s.getByRole('status')).toHaveTextContent('These limits take effect once this server runs Fleet 0.1.17 or later.')
  })
})
