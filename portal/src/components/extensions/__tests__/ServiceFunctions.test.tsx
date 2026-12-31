/** A service's functions as an organisation's admin sees them: what each reaches, a stop for all, further addresses. */
import { expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { OrganisationFunction, OrganisationFunctions } from '../../../types'
import { ServiceFunctions } from '../ServiceFunctions'

const BASE = '/v1/portal/orgs/org-acme/extensions/svc-crm/functions'
const FINANCE: OrganisationFunction = {
  sha256: 'ab12cd34ef56'.padEnd(64, '0'),
  name: 'finance',
  state: 'ready',
  reason: null,
  uploaded_at: '2026-12-31T10:00:00Z',
  size: 2048,
  handlers: ['client_balance'],
  addresses: [{ host: 'finance-db.acme.internal', port: 5432 }],
  secrets: ['FINANCE_DB_URL'],
  apt: [],
  memory_mb: 256,
  timeout_s: 10,
}

/** The server, keeping what the page changes. */
function serve(first: Partial<OrganisationFunctions> = {}) {
  let now: OrganisationFunctions = { functions: [FINANCE], stopped: false, addresses: [], ...first }
  const sent: unknown[] = []
  server.use(
    http.get(BASE, () => HttpResponse.json(now)),
    http.put(`${BASE}/:what`, async ({ request }) => {
      const body = (await request.json()) as Partial<OrganisationFunctions>
      sent.push(body)
      now = { ...now, ...body }
      return new HttpResponse(null, { status: 204 })
    }),
    http.delete(`${BASE}/:sha256`, ({ params }) => {
      sent.push(params.sha256)
      now = { ...now, functions: [] }
      return new HttpResponse(null, { status: 204 })
    }),
  )
  renderWithProviders(<ServiceFunctions orgId="org-acme" clientId="svc-crm" service="CRM" />)
  return sent
}

test('each function says what it does, where it reaches and with which secrets', async () => {
  serve({ functions: [FINANCE, { ...FINANCE, sha256: 'f'.repeat(64), name: 'files', state: 'failed', reason: 'boto3 did not import', addresses: [], secrets: [] }] })

  expect(await screen.findByText('finance-db.acme.internal:5432')).toBeInTheDocument()
  expect(screen.getByText('FINANCE_DB_URL')).toBeInTheDocument()
  expect(screen.getAllByText('client_balance')).toHaveLength(2)
  expect(screen.getByText('Ready')).toBeInTheDocument()
  expect(screen.getByText('Could not be prepared')).toBeInTheDocument()
  expect(screen.getByText('boto3 did not import')).toBeInTheDocument()
  expect(screen.getByText('Reaches no system.')).toBeInTheDocument()
  expect(screen.getByText('Uses no secret.')).toBeInTheDocument()
})

test('one switch stops them all and lets them run again', async () => {
  const sent = serve()

  const toggle = await screen.findByRole('switch', { name: 'Stop all functions' })
  expect(toggle).toHaveAttribute('aria-checked', 'false')
  await userEvent.click(toggle)
  expect(await screen.findByText('CRM’s functions are stopped')).toBeInTheDocument()
  await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true')
  await userEvent.click(toggle)
  await expect.poll(() => sent).toEqual([{ stopped: true }, { stopped: false }])
})

test('further addresses are saved as one list, and a wildcard is said at the field', async () => {
  const sent = serve()

  const field = await screen.findByRole('textbox', { name: 'Further addresses they may reach' })
  const save = screen.getByRole('button', { name: 'Save addresses' })
  expect(save).toBeDisabled()
  await userEvent.type(field, '*.acme.com:443')
  await userEvent.click(save)
  expect(field).toHaveAccessibleDescription(/“\*\.acme\.com:443” is not a host and a port/)
  await userEvent.clear(field)
  await userEvent.type(field, 'files.acme.com:443')
  await userEvent.click(save)
  expect(await screen.findByText('Addresses saved')).toBeInTheDocument()
  expect(sent).toEqual([{ addresses: [{ host: 'files.acme.com', port: 443 }] }])
  expect(screen.getByRole('textbox', { name: 'Further addresses they may reach' })).toHaveValue('files.acme.com:443')
})

test('deleting one asks first', async () => {
  const sent = serve()

  await userEvent.click(await screen.findByRole('button', { name: 'Delete finance, version ab12cd34ef56' }))
  const dialog = screen.getByRole('alertdialog')
  expect(within(dialog).getByText(/No new call of this version starts/)).toBeInTheDocument()
  expect(sent).toEqual([])
  await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('CRM has uploaded none yet.')).toBeInTheDocument()
  expect(sent).toEqual([FINANCE.sha256])
})
