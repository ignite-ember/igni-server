/**
 * Groups › a group › Move someone here, a page of its own. Everybody is in
 * exactly one group, so the page moves people rather than adding them: it
 * says which group each is in now, and moving asks first, naming the group
 * they leave and what changes for them, then goes back to People.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { MoveIntoGroupPage } from '../MoveIntoGroupPage'

const ENGINEERING = {
  id: 'g-1',
  org_id: 'demo-org-001',
  name: 'Engineering',
  description: 'The engineering team',
  mode: 'local_and_cloud',
  created_by_user_id: 'demo-user-001',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-15T00:00:00Z',
  member_count: 1,
  entry_count: 1,
  is_default: false,
}

const person = (id: string, email: string, fullName: string | null, status = 'active') => ({
  id,
  user_id: id,
  email,
  full_name: fullName,
  role: 'member',
  status,
  total_requests: 0,
  total_tokens: 0,
  last_active: null,
  joined_at: '2026-01-01T00:00:00Z',
})

function serve({ defaultMode = 'local_and_cloud' } = {}) {
  server.use(
    http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(ENGINEERING)),
    http.get('/v1/portal/groups/:groupId/members', () =>
      HttpResponse.json({ members: [{ id: 'gm-1', user_id: 'u-1', group_id: 'g-1', full_name: 'Alice Smith', email: 'alice@ember.sh' }], total: 1 }),
    ),
    http.get('/v1/portal/team', () =>
      HttpResponse.json({
        members: [
          person('u-1', 'alice@ember.sh', 'Alice Smith'),
          person('u-2', 'bob@ember.sh', 'Bob Jones'),
          person('u-3', 'carol@ember.sh', 'Carol White'),
          person('u-4', 'dee@ember.sh', null, 'invited'),
        ],
        total: 4,
      }),
    ),
    http.get('/v1/portal/groups', () =>
      HttpResponse.json({
        groups: [ENGINEERING, { ...ENGINEERING, id: 'g-default', name: 'Default', is_default: true, mode: defaultMode }, { ...ENGINEERING, id: 'g-legal', name: 'Legal' }],
        total: 3,
      }),
    ),
    http.get('/v1/portal/group-memberships', () =>
      HttpResponse.json({
        memberships: [
          { user_id: 'u-1', group_id: 'g-1', group_name: 'Engineering', is_default: false },
          { user_id: 'u-2', group_id: 'g-legal', group_name: 'Legal', is_default: false },
          { user_id: 'u-3', group_id: 'g-default', group_name: 'Default', is_default: true },
        ],
      }),
    ),
  )
}

function renderPage() {
  return renderWithProviders(
    <Routes>
      <Route path="/groups/:id/people/add" element={<MoveIntoGroupPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/groups/g-1/people/add' },
  )
}

describe('Move someone here', () => {
  test('is a page under the group, not a dialog', async () => {
    serve()
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Move someone to Engineering' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Groups' })).toHaveAttribute('href', '/groups')
    expect(crumbs.getByRole('link', { name: 'Engineering' })).toHaveAttribute('href', '/groups/g-1?tab=members')
    expect(crumbs.getByText('Move someone here')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('says which group each active person is in now, and who is already here', async () => {
    serve()
    renderPage()

    const bob = await screen.findByRole('listitem', { name: 'Bob Jones' })
    expect(bob).toHaveTextContent('bob@ember.sh · Currently in Legal')
    const alice = screen.getByRole('listitem', { name: 'Alice Smith' })
    expect(within(alice).getByText('Already here')).toBeInTheDocument()
    expect(within(alice).queryByRole('button')).not.toBeInTheDocument()
    // An invitation is not anyone to move yet.
    expect(screen.queryByRole('listitem', { name: 'dee@ember.sh' })).not.toBeInTheDocument()
  })

  test('the search narrows the people by name or address', async () => {
    serve()
    renderPage()
    await screen.findByRole('listitem', { name: 'Bob Jones' })

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search people' }), 'carol@')

    expect(screen.getByRole('listitem', { name: 'Carol White' })).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'Bob Jones' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search people' }), 'zzz')
    expect(screen.getByText('No one matches. Try a different search.')).toBeInTheDocument()
  })

  test('moving asks first, names the group they leave, moves them and goes back to People', async () => {
    let posted: unknown = null
    serve()
    server.use(
      http.post('/v1/portal/groups/:groupId/members', async ({ params, request }) => {
        posted = { group: params.groupId, body: await request.json() }
        return HttpResponse.json({})
      }),
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Move Bob Jones here' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Move Bob Jones to Engineering?' })
    expect(dialog).toHaveTextContent('Bob Jones leaves Legal and gets Engineering’s tools and agents instead, right away.')
    expect(posted).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    await expect.poll(() => posted).toEqual({ group: 'g-1', body: { user_id: 'u-2' } })
    expect(await screen.findByTestId('where')).toHaveTextContent('/groups/g-1?tab=members')
    expect(screen.getByText('Bob Jones moved to Engineering')).toBeInTheDocument()
  })

  test('moving someone in from a group that runs elsewhere says so', async () => {
    serve({ defaultMode: 'cloud' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Move Carol White here' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Move Carol White to Engineering?' })
    expect(dialog).toHaveTextContent('leaves Default and gets Engineering’s tools and agents instead, right away.')
    expect(dialog).toHaveTextContent('Carol White goes from cloud only to local + cloud.')
  })

  test("a refused move stays asking, with the server's reason, and nobody is sent anywhere", async () => {
    serve()
    server.use(http.post('/v1/portal/groups/:groupId/members', () => HttpResponse.json({ detail: 'Engineering runs only on computers' }, { status: 400 })))
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Move Bob Jones here' }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Move Bob Jones to Engineering?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move' }))

    expect(await within(dialog).findByText('Engineering runs only on computers')).toBeInTheDocument()
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('Escape goes back to the group’s People', async () => {
    serve()
    renderPage()
    await screen.findByRole('listitem', { name: 'Bob Jones' })

    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')

    expect(await screen.findByTestId('where')).toHaveTextContent('/groups/g-1?tab=members')
  })

  test('is for org admins only', async () => {
    serve()
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member' })))
    renderPage()

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
  })
})
