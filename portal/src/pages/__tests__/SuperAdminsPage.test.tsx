/**
 * Super admins: who owns the install, making one by address, and the
 * server's refusal to remove the last one shown as it is.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { SuperAdminsPage } from '../SuperAdminsPage'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

function serve(admins: { user_id: string; email: string; full_name: string | null }[]) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(ME)),
    http.get('/v1/portal/super-admins', () => HttpResponse.json(admins)),
  )
}

const BOSS = { user_id: 'boss', email: 'boss@acmecorp.io', full_name: 'The Boss' }
const DEPUTY = { user_id: 'dep', email: 'dep@acmecorp.io', full_name: null }

describe('SuperAdminsPage', () => {
  test('lists the super admins, marking you', async () => {
    serve([BOSS, DEPUTY])
    renderWithProviders(<SuperAdminsPage />)
    expect(await screen.findByText('The Boss')).toBeInTheDocument()
    expect(screen.getByText('boss@acmecorp.io')).toBeInTheDocument()
    expect(screen.getByText('You')).toBeInTheDocument()
    expect(screen.getByText('Server settings · apply to every organisation')).toBeInTheDocument()
  })

  test('adding asks first, then makes them one by address', async () => {
    let sent: unknown = null
    serve([BOSS])
    server.use(
      http.post('/v1/portal/super-admins', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(DEPUTY, { status: 201 })
      }),
    )
    renderWithProviders(<SuperAdminsPage />)
    await screen.findByText('The Boss')
    await userEvent.click(screen.getByRole('button', { name: 'Add super admin' }))
    const dialog = await screen.findByRole('dialog', { name: 'Add super admin' })
    await userEvent.type(within(dialog).getByLabelText('Email'), 'deputy@acmecorp.io')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
    const confirm = await screen.findByRole('alertdialog', { name: 'Give deputy@acmecorp.io full control of this server?' })
    expect(sent).toBeNull()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Make super admin' }))
    await expect.poll(() => sent).toEqual({ email: 'deputy@acmecorp.io' })
  })

  test('an unknown address says what to do', async () => {
    serve([BOSS])
    server.use(http.post('/v1/portal/super-admins', () => HttpResponse.json({ detail: 'No such user' }, { status: 404 })))
    renderWithProviders(<SuperAdminsPage />)
    await screen.findByText('The Boss')
    await userEvent.click(screen.getByRole('button', { name: 'Add super admin' }))
    await userEvent.type(screen.getByLabelText('Email'), 'who@x.io')
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Make super admin' }))
    expect(await screen.findByText('No account uses who@x.io. Ask them to sign in once, then add them here.')).toBeInTheDocument()
  })

  test('the last one cannot be removed, and says why', async () => {
    serve([BOSS])
    renderWithProviders(<SuperAdminsPage />)
    const remove = await screen.findByRole('button', { name: /Remove boss@acmecorp.io as super admin/i })
    expect(remove).toBeDisabled()
    expect(remove).toHaveAttribute('title', "The last super admin can't be removed")
  })

  test('removing asks first; Cancel removes nobody', async () => {
    let removed = ''
    serve([BOSS, DEPUTY])
    server.use(
      http.delete('/v1/portal/super-admins/:id', ({ params }) => {
        removed = String(params.id)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<SuperAdminsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /Remove dep@acmecorp.io as super admin/i }))
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove dep@acmecorp.io as super admin?' })
    expect(dialog).toHaveTextContent('They keep their organisation role.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(removed).toBe('')
    await userEvent.click(screen.getByRole('button', { name: /Remove dep@acmecorp.io as super admin/i }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await expect.poll(() => removed).toBe('dep')
  })

  test("shows the server's reason when a removal is refused", async () => {
    serve([BOSS, DEPUTY])
    server.use(
      http.delete('/v1/portal/super-admins/:id', () =>
        HttpResponse.json({ detail: 'This is the only super admin. Make somebody else one first.' }, { status: 409 }),
      ),
    )
    renderWithProviders(<SuperAdminsPage />)
    await userEvent.click(await screen.findByRole('button', { name: /Remove dep@acmecorp.io as super admin/i }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    expect(await screen.findByText('This is the only super admin. Make somebody else one first.')).toBeInTheDocument()
  })

  test('is not for anybody else', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false })))
    renderWithProviders(<SuperAdminsPage />)
    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })
})
