/**
 * Your account → My secrets: the person's own named secrets, read from and
 * saved to `/portal/me/secrets`, with the copy saying only their own cloud
 * igni gets them and that they override group secrets of the same name.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { SettingsPage } from '../SettingsPage'

const MINE = { name: 'GITHUB_TOKEN', updated_at: '2026-05-28T12:00:00Z', updated_by: 'me@ember.sh' }

describe('My secrets', () => {
  test('the account page lists your own secrets and says where they go', async () => {
    server.use(http.get('/v1/portal/me/secrets', () => HttpResponse.json({ secrets: [MINE] })))

    renderWithProviders(<SettingsPage />, { route: '/settings' })

    const section = (await screen.findByRole('heading', { name: 'My secrets' })).closest('section') as HTMLElement
    expect(await within(section).findByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(within(section).getByText(/Only your own cloud igni's agents get these, as environment variables in their shell commands/)).toBeInTheDocument()
    expect(within(section).getByText(/They override group secrets of the same name/)).toBeInTheDocument()
  })

  test('a secret you add is saved under you', async () => {
    let sent: { name: string; body: unknown } | null = null
    server.use(
      http.put('/v1/portal/me/secrets/:name', async ({ request, params }) => {
        sent = { name: String(params.name), body: await request.json() }
        return HttpResponse.json({ ...MINE, name: params.name }, { status: 201 })
      }),
    )
    renderWithProviders(<SettingsPage />, { route: '/settings' })

    const section = (await screen.findByRole('heading', { name: 'My secrets' })).closest('section') as HTMLElement
    await userEvent.click(within(section).getByRole('button', { name: 'Add secret' }))
    const dialog = screen.getByRole('dialog', { name: 'Add secret' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'NPM_TOKEN')
    await userEvent.type(within(dialog).getByLabelText('Value'), 's3cr3t')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => sent).toEqual({ name: 'NPM_TOKEN', body: { value: 's3cr3t' } })
  })
})
