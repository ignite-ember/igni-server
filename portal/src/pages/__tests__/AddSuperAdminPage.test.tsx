/**
 * Server › Super admins › Add super admin, a page of its own: an address
 * with an account, a confirmation that names what they will control, and
 * an unknown address answered with what to do about it.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { Where } from '../../test/Where'
import { AddSuperAdminPage } from '../AddSuperAdminPage'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

function renderPage(me: Record<string, unknown> = ME) {
  server.use(http.get('/v1/portal/me', () => HttpResponse.json(me)))
  renderWithProviders(
    <Routes>
      <Route path="/super-admins/add" element={<AddSuperAdminPage />} />
      <Route path="*" element={<Where />} />
    </Routes>,
    { route: '/super-admins/add' },
  )
}

const email = () => screen.getByRole('textbox', { name: 'Email' })

describe('Add super admin', () => {
  test('is a page under Super admins, not a dialog', async () => {
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'Add super admin' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Super admins' })).toHaveAttribute('href', '/super-admins')
    expect(crumbs.getByText('Add super admin')).toHaveAttribute('aria-current', 'page')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('asks first, then makes them one by address and goes back to Super admins', async () => {
    let sent: unknown = null
    server.use(
      http.post('/v1/portal/super-admins', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ user_id: 'dep', email: 'deputy@acmecorp.io', full_name: null }, { status: 201 })
      }),
    )
    renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), ' deputy@acmecorp.io ')
    await userEvent.click(screen.getByRole('button', { name: 'Add super admin' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Give deputy@acmecorp.io full control of this server?' })
    expect(sent).toBeNull()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Make super admin' }))

    await expect.poll(() => sent).toEqual({ email: 'deputy@acmecorp.io' })
    expect(await screen.findByTestId('where')).toHaveTextContent('/super-admins')
    expect(screen.getByText('deputy@acmecorp.io is now a super admin')).toBeInTheDocument()
  })

  test('cancelling the confirmation sends nothing and keeps the page', async () => {
    let sent = false
    server.use(http.post('/v1/portal/super-admins', () => ((sent = true), HttpResponse.json({}))))
    renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'deputy@acmecorp.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add super admin' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    expect(sent).toBe(false)
    expect(email()).toHaveValue('deputy@acmecorp.io')
  })

  test('an empty address is said at the field, without asking', async () => {
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Add super admin' }))

    expect(email()).toHaveAccessibleDescription(/Enter their email address/)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('an unknown address says, at the field, what to do', async () => {
    server.use(http.post('/v1/portal/super-admins', () => HttpResponse.json({ detail: 'No such user' }, { status: 404 })))
    renderPage()

    await userEvent.type(await screen.findByRole('textbox', { name: 'Email' }), 'who@x.io')
    await userEvent.click(screen.getByRole('button', { name: 'Add super admin' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Make super admin' }))

    await expect.poll(() => email().getAttribute('aria-invalid')).toBe('true')
    expect(email()).toHaveAccessibleDescription(/No account uses who@x.io. Ask them to sign in once, then add them here./)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test('Cancel and Escape go back to Super admins', async () => {
    renderPage()

    expect(await screen.findByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/super-admins')
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(await screen.findByTestId('where')).toHaveTextContent('/super-admins')
  })

  test('is for super admins only', async () => {
    renderPage({ ...ME, is_super_admin: false })

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })
})
