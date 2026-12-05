/**
 * GroupsPage tests — covers the observable shape of the groups list.
 */
import { afterEach, describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, cleanup, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { GroupsPage } from '../GroupsPage'
import { OVERVIEW } from '../../test/fixtures/vmProfiles'

afterEach(() => {
  cleanup()
  server.resetHandlers()
})

const GROUPS_DATA = {
  groups: [
    {
      id: 'g-1',
      org_id: 'demo-org-001',
      name: 'Engineering',
      description: 'The engineering team',
      created_by_user_id: 'demo-user-001',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      member_count: 3,
      entry_count: 2,
    },
    {
      id: 'g-2',
      org_id: 'demo-org-001',
      name: 'Contractors',
      description: null,
      created_by_user_id: 'demo-user-001',
      created_at: '2026-02-01T00:00:00Z',
      updated_at: '2026-02-01T00:00:00Z',
      member_count: 1,
      entry_count: 0,
    },
  ],
  total: 2,
}

describe('GroupsPage', () => {
  test('renders groups list', async () => {
    server.use(
      http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    expect(await screen.findByText('Engineering')).toBeInTheDocument()
    expect(screen.getByText('Contractors')).toBeInTheDocument()
  })

  test('each group is a card linking to it by its exact name', async () => {
    server.use(http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)))
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    expect(await screen.findByRole('link', { name: 'Engineering' })).toHaveAttribute('href', '/groups/g-1')
    expect(screen.getByRole('link', { name: 'Contractors' })).toHaveAttribute('href', '/groups/g-2')
    const card = screen.getByRole('listitem', { name: 'Engineering' })
    expect(card).toHaveTextContent('2 tools & agents')
    expect(card).toHaveTextContent('3 people')
    expect(within(screen.getByRole('list', { name: 'Your groups' })).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  describe('each card names the cloud workspace profile its people get', () => {
    const PROFILES = {
      ...OVERVIEW,
      groups: [
        { id: 'g-1', name: 'Engineering', vm_profile_id: 'p-browser', member_count: 3 },
        { id: 'g-2', name: 'Contractors', vm_profile_id: null, member_count: 1 },
      ],
    }

    test('its own, or the org default', async () => {
      server.use(
        http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(PROFILES)),
      )
      renderWithProviders(<GroupsPage />, { route: '/groups' })

      const engineering = await screen.findByRole('listitem', { name: 'Engineering' })
      expect(await within(engineering).findByLabelText('Cloud workspace profile: Browser')).toBeInTheDocument()
      // Even a group with nothing in it yet.
      expect(within(screen.getByRole('listitem', { name: 'Contractors' })).getByLabelText('Cloud workspace profile: Org default (Standard)')).toBeInTheDocument()
    })

    test('none for a group whose people run igni only on their computers', async () => {
      server.use(
        http.get('/v1/portal/groups', () =>
          HttpResponse.json({ ...GROUPS_DATA, groups: [{ ...GROUPS_DATA.groups[0], mode: 'local' }, GROUPS_DATA.groups[1]] }),
        ),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () => HttpResponse.json(PROFILES)),
      )
      renderWithProviders(<GroupsPage />, { route: '/groups' })

      expect(await screen.findByLabelText('Cloud workspace profile: Org default (Standard)')).toBeInTheDocument()
      expect(within(screen.getByRole('listitem', { name: 'Engineering' })).queryByLabelText(/^Cloud workspace profile/)).not.toBeInTheDocument()
    })

    test('but an app in such a group still gets its profile, so its card names it', async () => {
      server.use(
        http.get('/v1/portal/groups', () =>
          HttpResponse.json({ ...GROUPS_DATA, groups: [{ ...GROUPS_DATA.groups[0], mode: 'local' }, GROUPS_DATA.groups[1]] }),
        ),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', () =>
          HttpResponse.json({ ...PROFILES, apps: [{ id: 'a-1', name: 'Triage bot', vm_profile_id: null, group_id: 'g-1' }] }),
        ),
      )
      renderWithProviders(<GroupsPage />, { route: '/groups' })

      const engineering = await screen.findByRole('listitem', { name: 'Engineering' })
      expect(await within(engineering).findByLabelText('Cloud workspace profile: Browser')).toBeInTheDocument()
    })

    test('a member, who cannot read the profiles, is not asked for them', async () => {
      const asked: string[] = []
      server.use(
        http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member', org_id: 'demo-org-001' })),
        http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)),
        http.get('/v1/portal/orgs/demo-org-001/vm-profiles', ({ request }) => {
          asked.push(request.url)
          return HttpResponse.json(PROFILES)
        }),
      )
      renderWithProviders(<GroupsPage />, { route: '/groups' })

      expect(await screen.findByRole('listitem', { name: 'Engineering' })).toBeInTheDocument()
      expect(screen.queryByLabelText(/^Cloud workspace profile/)).not.toBeInTheDocument()
      expect(asked).toEqual([])
    })
  })

  test('a group with nothing in it says its members get no tools', async () => {
    server.use(http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)))
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    expect(await screen.findByText('Nothing yet: members get no tools')).toBeInTheDocument()
  })

  test('Default stands apart as the built-in template, and an admin can copy it', async () => {
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          groups: [{ ...GROUPS_DATA.groups[0], id: 'g-0', name: 'Default', is_default: true, entry_count: 20 }, GROUPS_DATA.groups[1]],
          total: 2,
        }),
      ),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    // With groups of its own, the page opens on them; Default is under Built in.
    expect(await screen.findByRole('button', { name: /^Your groups/ })).toHaveAttribute('aria-pressed', 'true')
    expect(within(screen.getByRole('list', { name: 'Your groups' })).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.queryByRole('link', { name: 'Default' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Built in/ }))
    expect(screen.getByRole('link', { name: 'Default' })).toHaveAttribute('href', '/groups/g-0')
    expect(screen.getByText(/can't be edited; copy it to make your own/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Copy Default to make your own' })).toHaveAttribute('href', '/groups/g-0/copy')
  })

  test('an admin gets New group; a member does not', async () => {
    server.use(http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)))
    const { unmount } = renderWithProviders(<GroupsPage />, { route: '/groups' })
    expect(await screen.findByRole('link', { name: 'New group' })).toHaveAttribute('href', '/groups/new')
    unmount()

    server.use(
      http.get('/v1/portal/me', () =>
        HttpResponse.json({ user_id: 'u', email: 'm@e.sh', full_name: 'M', created_at: '2026-01-01T00:00:00Z', role: 'member', org_id: 'demo-org-001', organizations: [] }),
      ),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    await screen.findByRole('link', { name: 'Engineering' })
    expect(screen.queryByRole('link', { name: 'New group' })).not.toBeInTheDocument()
  })

  test('with only Default, says everyone gets it and what to do next', async () => {
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({ groups: [{ ...GROUPS_DATA.groups[0], name: 'Default', is_default: true }], total: 1 }),
      ),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    // A new organisation lands on Built in, where Default and its Copy action are.
    expect(await screen.findByRole('button', { name: /^Built in/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('link', { name: 'Default' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Your groups/ }))
    expect(screen.getByText('No groups of your own yet')).toBeInTheDocument()
    expect(screen.getByText(/Everyone gets Default until you make a group/)).toBeInTheDocument()
  })

  test('the help line says one group per person, and that Default catches everyone else', async () => {
    server.use(http.get('/v1/portal/groups', () => HttpResponse.json(GROUPS_DATA)))
    renderWithProviders(<GroupsPage />, { route: '/groups' })
    expect(await screen.findByText(/Each person is in one group/)).toBeInTheDocument()
  })
})

describe('what a group does to its people', () => {
  /**
   * A group is exactly what its members get, so the one thing the list
   * cannot show is the entry content. The model it pins can be, and was
   * previously invisible until you opened the group.
   */
  function withGroups(over: Record<string, unknown>) {
    server.use(
      http.get('/v1/portal/groups', () =>
        HttpResponse.json({
          groups: [{ ...GROUPS_DATA.groups[0], ...over }],
          total: 1,
        }),
      ),
    )
    renderWithProviders(<GroupsPage />, { route: '/groups' })
  }

  test('the pinned model is on the row', async () => {
    withGroups({ default_model: 'legal-reviewer' })

    expect(await screen.findByText('legal-reviewer')).toBeInTheDocument()
  })


  test('a group with no model pinned stays quiet', async () => {
    withGroups({ default_model: null })

    await screen.findByText('Engineering')
    expect(screen.queryByText('legal-reviewer')).not.toBeInTheDocument()
  })
})
