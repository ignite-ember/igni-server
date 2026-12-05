/**
 * Groups › a group › Copy, a page of its own: the copy's name starts as
 * "<name> (copy)", copying opens the copy, and nobody is moved into it.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { CopyGroupPage } from '../CopyGroupPage'

const DEFAULT_GROUP = {
  id: 'g-0',
  org_id: 'demo-org-001',
  name: 'Default',
  description: null,
  created_by_user_id: 'demo-user-001',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  member_count: 3,
  entry_count: 19,
  is_default: true,
}

function renderPage(sent: { body: unknown } = { body: null }, answer?: () => Response) {
  server.use(
    http.get('/v1/portal/groups/:groupId', () => HttpResponse.json(DEFAULT_GROUP)),
    http.post('/v1/portal/groups/g-0/copy', async ({ request }) => {
      sent.body = await request.json()
      return answer?.() ?? HttpResponse.json({ ...DEFAULT_GROUP, id: 'g-copy', name: 'Platform', is_default: false }, { status: 201 })
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/groups/:id/copy" element={<CopyGroupPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/groups/g-0/copy' },
  )
  return sent
}

describe('Copy group', () => {
  test('is a page under the group, not a dialog', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Copy Default' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Groups' })).toHaveAttribute('href', '/groups')
    expect(crumbs.getByRole('link', { name: 'Default' })).toHaveAttribute('href', '/groups/g-0')
    expect(crumbs.getByText('Copy')).toHaveAttribute('aria-current', 'page')
    expect(screen.getByText(/Nobody is moved into it/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('copies it under a new name and opens the copy', async () => {
    const sent = renderPage()

    const name = await screen.findByRole('textbox', { name: 'Name of the copy' })
    expect(name).toHaveValue('Default (copy)')
    await userEvent.clear(name)
    await userEvent.type(name, ' Platform ')
    await userEvent.click(screen.getByRole('button', { name: 'Copy group' }))

    await expect.poll(() => sent.body).toEqual({ name: 'Platform' })
    expect(await screen.findByTestId('where')).toHaveTextContent('/groups/g-copy')
    expect(screen.getByText('Platform created')).toBeInTheDocument()
  })

  test('an empty name is said at the field, and nothing is sent', async () => {
    const sent = renderPage()

    await userEvent.clear(await screen.findByRole('textbox', { name: 'Name of the copy' }))
    await userEvent.click(screen.getByRole('button', { name: 'Copy group' }))

    expect(screen.getByRole('textbox', { name: 'Name of the copy' })).toHaveAccessibleDescription('Give the copy a name')
    expect(sent.body).toBeNull()
  })

  test("the server's refusal is said at the name, and the page stays", async () => {
    renderPage({ body: null }, () => HttpResponse.json({ detail: 'A group named Default (copy) already exists' }, { status: 409 }))

    await userEvent.click(await screen.findByRole('button', { name: 'Copy group' }))

    await expect
      .poll(() => screen.getByRole('textbox', { name: 'Name of the copy' }).getAttribute('aria-describedby') ?? '')
      .toContain('error')
    expect(screen.getByRole('textbox', { name: 'Name of the copy' })).toHaveAccessibleDescription('A group named Default (copy) already exists')
    expect(screen.queryByTestId('where')).not.toBeInTheDocument()
  })

  test('Cancel and Escape go back to the group', async () => {
    renderPage()

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/groups/g-0')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByTestId('where')).toHaveTextContent('/groups/g-0')
  })

  test('is for org admins only', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ user_id: 'm', email: 'm@x.io', full_name: null, created_at: null, role: 'member' })))
    renderPage()

    expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
  })
})
