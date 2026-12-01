/**
 * Server › Run across organisations: the only place the platform scope
 * exists. A super admin queues it after typing the command again; anyone
 * else gets the page's lock and nothing is sent.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ServerCommandsPage } from '../ServerCommandsPage'

function me(superAdmin: boolean, role: 'admin' | 'member' = 'admin') {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({ user_id: 'u1', email: 'a@x.io', full_name: 'A', role, is_super_admin: superAdmin, org_id: 'demo-org-001', organizations: [] }),
    ),
    http.get('/v1/portal/deployment/organizations', () =>
      HttpResponse.json([
        { id: 'o1', slug: 'a', display_name: 'A', domains: [], members: 3 },
        { id: 'o2', slug: 'b', display_name: 'B', domains: [], members: 1 },
      ]),
    ),
  )
}

describe('ServerCommandsPage', () => {
  test('a super admin queues for every organisation only after typing the command again', async () => {
    me(true)
    let sent: unknown = null
    server.use(
      http.post('/v1/vm/jobs', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ jobs: [{}, {}] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderWithProviders(<ServerCommandsPage />)

    expect(await screen.findByText(/Every workspace in every organisation \(2 organisations now\)/)).toBeInTheDocument()
    await user.type(screen.getByRole('textbox', { name: 'Command' }), 'apt-get update')
    await user.click(screen.getByRole('button', { name: 'Queue' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Run as admin in every organisation?' })
    expect(dialog).toHaveTextContent('every workspace in every organisation on this server (2 organisations now)')
    const go = within(dialog).getByRole('button', { name: 'Queue' })
    expect(go).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), 'apt-get updat')
    expect(go).toBeDisabled()
    await user.type(within(dialog).getByRole('textbox'), 'e')
    expect(sent).toBeNull()
    await user.click(go)
    await expect.poll(() => sent).toEqual({ scope: { kind: 'platform', id: null }, command: 'apt-get update' })
    expect(await screen.findByText('Queued in every organisation')).toBeInTheDocument()
  })

  test('Queue with nothing typed says so and asks nothing', async () => {
    me(true)
    renderWithProviders(<ServerCommandsPage />)
    await userEvent.click(await screen.findByRole('button', { name: 'Queue' }))
    expect(screen.getByText('Type the command to run.')).toBeInTheDocument()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  test.each([
    ['an org admin', 'admin'],
    ['a member', 'member'],
  ] as const)('%s who is not a super admin gets no form and sends nothing', async (_who, role) => {
    me(false, role)
    let sent = false
    server.use(http.post('/v1/vm/jobs', () => { sent = true; return HttpResponse.json({}) }))
    renderWithProviders(<ServerCommandsPage />)

    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Command' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Queue' })).not.toBeInTheDocument()
    expect(sent).toBe(false)
  })
})
