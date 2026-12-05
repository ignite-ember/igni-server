/**
 * One member's secrets on a page of their own, under Team, for an org admin:
 * names only, set and replaced under that member, never anyone else.
 */
import { expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { MemberSecretsPage } from '../MemberSecretsPage'

const TEAM = {
  members: [
    { user_id: 'u-1', email: 'alex@ember.sh', full_name: 'Alex', role: 'admin', status: 'active', created_at: '2026-01-01T00:00:00Z' },
    { user_id: 'u-2', email: 'bob@ember.sh', full_name: 'Bob', role: 'member', status: 'active', created_at: '2026-01-01T00:00:00Z' },
  ],
  total: 2,
}

function renderAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/team/:userId/secrets" element={<MemberSecretsPage />} />
      <Route path="/team" element={<p>The Team page</p>} />
    </Routes>,
    { route },
  )
}

test("a member's secrets are listed by name under Team › the member", async () => {
  server.use(
    http.get('/v1/portal/team', () => HttpResponse.json(TEAM)),
    http.get('/v1/portal/members/:userId/secrets', ({ params }) =>
      HttpResponse.json({
        secrets: params.userId === 'u-2' ? [{ name: 'BOBS_TOKEN', updated_at: '2026-05-28T12:00:00Z', updated_by: 'alex@ember.sh' }] : [],
      }),
    ),
  )

  renderAt('/team/u-2/secrets')

  expect(await screen.findByRole('heading', { level: 1, name: "Bob's secrets" })).toBeInTheDocument()
  const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
  expect(crumbs.getByRole('link', { name: 'Team' })).toHaveAttribute('href', '/team')
  expect(crumbs.getByText("Bob's secrets")).toHaveAttribute('aria-current', 'page')
  expect(await screen.findByText('BOBS_TOKEN')).toBeInTheDocument()
  expect(screen.getByText(/Only Bob's own cloud igni's agents get these.*override group secrets of the same name/)).toBeInTheDocument()

  // Adding one is a page under this one (SecretPage.test.tsx).
  expect(screen.getByRole('link', { name: 'Add secret' })).toHaveAttribute('href', '/team/u-2/secrets/new')
})

test('a person who is not in the team says so', async () => {
  server.use(http.get('/v1/portal/team', () => HttpResponse.json(TEAM)))

  renderAt('/team/u-gone/secrets')

  expect(await screen.findByText('This person may have left the team.')).toBeInTheDocument()
})

test('somebody who is not an admin is told the page is not for them', async () => {
  server.use(http.get('/v1/portal/team', () => HttpResponse.json({ detail: 'Admins only' }, { status: 403 })))

  renderAt('/team/u-2/secrets')

  expect(await screen.findByText('Organisation admins only')).toBeInTheDocument()
})
