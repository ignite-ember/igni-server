/**
 * Every page that replaced a dialog is in the real route table: opening its
 * address renders that page, in the app's frame, with its breadcrumbs —
 * not a redirect to the dashboard, which is what a missing route does.
 */
import { beforeEach, describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { render, screen, within } from '@testing-library/react'

import App from '../../App'
import { server } from '../../test/server'

beforeEach(() => {
  localStorage.setItem('igni_token', 'tok-create-pages')
  server.use(
    http.get('/v1/portal/apps/:appId', () => HttpResponse.json({ app_id: 'app-1', name: 'Review bot', thumbprint: 't' })),
    http.get('/v1/portal/orgs/:orgId/erasures', ({ params }) => HttpResponse.json({ org_id: params.orgId, erasures: [] })),
    http.get('/v1/portal/orgs/:orgId/exports', () => HttpResponse.json({ exports: [] })),
  )
})

describe('the pages that replaced dialogs are routes', () => {
  test.each([
    ['/apps/new', 'Register app', 'Apps'],
    ['/team/add', 'Add people', 'Team'],
    ['/groups/g-1/people/add', 'Move someone to Engineering', 'Groups'],
    ['/groups/g-1/copy', 'Copy Engineering', 'Groups'],
    ['/groups/g-1/secrets/new', 'Add secret', 'Groups'],
    ['/apps/app-1/secrets/new', 'Add secret', 'Apps'],
    ['/team/demo-user-001/secrets/new', 'Add secret', 'Team'],
    ['/settings/secrets/new', 'Add secret', 'Your account'],
    ['/settings/keys/new', 'Create key', 'Your account'],
    ['/organisations/new', 'Create organisation', 'Organisations'],
    ['/organisations/demo-org-001', 'Demo Org', 'Demo Org'],
    ['/super-admins/add', 'Add super admin', 'Super admins'],
    ['/compliance/requests/new', 'New data request', 'Activity & compliance'],
    ['/compliance/retention/hold/person/u-9', 'Hold', 'Activity & compliance'],
  ])('%s renders %s', async (path, heading, firstCrumb) => {
    window.history.pushState({}, '', path)
    render(<App />)

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
    expect(window.location.pathname).toBe(path)
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getAllByRole('listitem')[0]).toHaveTextContent(firstCrumb)
  })
})
