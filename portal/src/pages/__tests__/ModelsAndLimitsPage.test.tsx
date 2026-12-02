/** Models & limits: a server page whose tabs are Model connections and Server limits, kept in `?tab=`. */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { ModelsAndLimitsPage } from '../ModelsAndLimitsPage'

const ME = { user_id: 'boss', email: 'boss@acme.io', full_name: 'Boss', created_at: '2026-01-01T00:00:00Z', organizations: [], is_super_admin: true }

describe('ModelsAndLimitsPage', () => {
  test('opens on Model connections and switches to Server limits, under one h1', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(ME)))
    renderWithProviders(<ModelsAndLimitsPage />, { route: '/inference' })

    expect(await screen.findByRole('button', { name: 'Model connections' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Models & limits')

    await userEvent.click(screen.getByRole('button', { name: 'Server limits' }))
    expect(screen.getByRole('button', { name: 'Server limits' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  test('opens the tab named in ?tab=', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(ME)))
    renderWithProviders(<ModelsAndLimitsPage />, { route: '/inference?tab=limits' })
    expect(await screen.findByRole('button', { name: 'Server limits' })).toHaveAttribute('aria-pressed', 'true')
  })
})
