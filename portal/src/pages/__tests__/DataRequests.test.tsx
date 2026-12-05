/**
 * Activity & compliance › Data requests in the page model: "New request" in
 * the header opens a page of its own with the three kinds, each explained,
 * and lands back here; requests are cards with a state chip and their own
 * action at the top right; what cannot be undone asks first and names who
 * is affected. A report started on New request keeps collecting while the
 * admin moves between the two pages.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import client from '../../api/client'
import { chooseOption } from '../../test/chooseOption'
import type { Erasure, ProducerExport } from '../../types'
import { forgetVisitRequests } from '../../components/compliance/visitRequests'
import { CompliancePage } from '../CompliancePage'
import { NewDataRequestPage } from '../NewDataRequestPage'

const ME = { user_id: 'me', email: 'ada@x.io', full_name: 'Ada', role: 'admin', org_id: 'o1' }
const SAM: Erasure = {
  producer: { kind: 'person', id: 'u-sam' },
  name: 'Sam Rivera',
  incarnation: 'i1',
  removed_at: '2026-11-01T00:00:00Z',
  erase_at: '2026-12-20T00:00:00Z',
  state: 'scheduled',
  erased_at: null,
  legal_hold: false,
  exports: 1,
  discarded_by_user_id: null,
  discarded_at: null,
}
const READY: ProducerExport = {
  export_id: 'e1',
  org_id: 'o1',
  producer: { kind: 'person', id: 'u-sam' },
  incarnation: 'i1',
  state: 'ready',
  requested_by_user_id: 'me',
  requested_at: '2026-11-30T10:00:00Z',
  handed_out_at: null,
  finished_at: '2026-11-30T10:05:00Z',
  size: 10,
  error: null,
  expires_at: '2026-12-07T00:00:00Z',
}

function serve({ exports = [] as ProducerExport[], erasures = [] as Erasure[] } = {}) {
  return vi.spyOn(client, 'get').mockImplementation((url: string) => {
    if (url === '/portal/me') return Promise.resolve({ data: ME } as never)
    if (url === '/portal/team') return Promise.resolve({ data: { members: [] } } as never)
    if (url === '/portal/orgs/o1/exports') return Promise.resolve({ data: { exports } } as never)
    if (url === '/portal/orgs/o1/erasures') return Promise.resolve({ data: { org_id: 'o1', erasures } } as never)
    return Promise.resolve({ data: { events: [], next_before: null } } as never)
  })
}

function renderTab(at = '/compliance?tab=data-requests') {
  const router = createMemoryRouter(
    [
      { path: '/compliance', element: <CompliancePage /> },
      { path: '/compliance/requests/new', element: <NewDataRequestPage /> },
    ],
    { initialEntries: [at] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

/** From the tab, New request's page, with `kind` chosen. */
async function newRequest(kind?: RegExp) {
  await userEvent.click(await screen.findByRole('link', { name: 'New request' }))
  const page = await screen.findByRole('form', { name: 'New data request' })
  if (kind) await userEvent.click(within(page).getByRole('radio', { name: kind }))
  return page
}

afterEach(() => {
  vi.restoreAllMocks()
  forgetVisitRequests()
})

describe('Data requests', () => {
  it('nothing yet is a calm empty state, and New request offers the three kinds, each explained', async () => {
    serve()
    renderTab()
    expect(await screen.findByText('No data requests')).toBeInTheDocument()

    const dialog = await newRequest()
    const kinds = within(dialog).getAllByRole('radio')
    expect(kinds.map((k) => k.closest('label')?.querySelector('.radio-card-title')?.textContent)).toEqual([
      "Export a person's data",
      "Erase a former member's workspace",
      'Redact a person from stored records',
    ])
    expect(dialog).toHaveTextContent('GDPR Article 15')
    expect(dialog).toHaveTextContent('GDPR Article 17')
    expect(dialog).toHaveTextContent('Everyone else in the same events stays')
  })

  it('an export with no address is refused before anything is sent', async () => {
    serve()
    const post = vi.spyOn(client, 'post')
    renderTab()
    const dialog = await newRequest()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Produce report' }))
    expect(within(dialog).getByText('Enter the address the request is about.')).toBeInTheDocument()
    expect(post).not.toHaveBeenCalled()
  })

  it('an export becomes a card: Ready with Download at its top right, and the whole report on demand', async () => {
    serve()
    vi.spyOn(client, 'post').mockResolvedValue({
      data: { subject: 'jane@example.com', withheld: ['users.hashed_password'], processing: { controller: 'The organisation' } },
    } as never)
    renderTab()
    const dialog = await newRequest()
    await userEvent.type(within(dialog).getByLabelText('Email address'), 'jane@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Produce report' }))

    const card = await screen.findByRole('listitem', { name: 'jane@example.com' })
    expect(await within(card).findByText('Ready')).toBeInTheDocument()
    const download = within(card).getByRole('button', { name: 'Download the report for jane@example.com' })
    expect(download.closest('.card-actions')).not.toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: 'Show the report' }))
    const text = (within(card).getByLabelText('Report for jane@example.com') as HTMLTextAreaElement).value
    expect(text).toContain('users.hashed_password')
    expect(text).toContain('controller')
  })

  it('an export still collecting can be cancelled from its card', async () => {
    serve()
    let signal: AbortSignal | undefined
    vi.spyOn(client, 'post').mockImplementation((_url, _body, config) => {
      signal = (config as { signal?: AbortSignal } | undefined)?.signal
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))))
    })
    renderTab()
    const dialog = await newRequest()
    await userEvent.type(within(dialog).getByLabelText('Email address'), 'jane@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Produce report' }))

    const card = await screen.findByRole('listitem', { name: 'jane@example.com' })
    expect(within(card).getByText('Collecting')).toBeInTheDocument()
    const cancel = within(card).getByRole('button', { name: 'Cancel the export for jane@example.com' })
    expect(cancel.closest('.card-actions')).not.toBeNull()
    await userEvent.click(cancel)
    expect(signal?.aborted).toBe(true)
    expect(await within(card).findByText('Cancelled')).toBeInTheDocument()
    expect(within(card).queryByRole('button')).not.toBeInTheDocument()
  })

  it('a redaction asks first, names the address, and wants it typed again exactly', async () => {
    serve()
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: { email: 'jane@example.com', events_redacted: 0, logins_included: 0 } } as never)
    renderTab()
    const dialog = await newRequest(/Redact a person/)
    await userEvent.type(within(dialog).getByLabelText('Email address'), 'jane@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }))

    const confirm = screen.getByRole('alertdialog', { name: 'Redact jane@example.com from stored records?' })
    const go = within(confirm).getByRole('button', { name: 'Redact' })
    await userEvent.type(within(confirm).getByRole('textbox'), 'jane@example.co')
    expect(go).toBeDisabled()
    await userEvent.type(within(confirm).getByRole('textbox'), 'm')
    expect(post).not.toHaveBeenCalled()
    await userEvent.click(go)

    await waitFor(() => expect(post).toHaveBeenCalledWith('/portal/erasure', { email: 'jane@example.com' }))
    const card = await screen.findByRole('listitem', { name: 'jane@example.com' })
    // "Redacted nothing" reads as a likely misspelling, not as success.
    expect(within(card).getByText('Nothing to redact.')).toBeInTheDocument()
    expect(within(card).getByText(/Check the spelling/)).toBeInTheDocument()
  })

  it("a refused redaction says the server's reason in the confirm", async () => {
    serve()
    vi.spyOn(client, 'post').mockRejectedValue({ response: { status: 422, data: { detail: 'That is not an email address.' } } })
    renderTab()
    const dialog = await newRequest(/Redact a person/)
    await userEvent.type(within(dialog).getByLabelText('Email address'), 'jane@example.com')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }))
    const confirm = screen.getByRole('alertdialog')
    await userEvent.type(within(confirm).getByRole('textbox'), 'jane@example.com')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Redact' }))
    expect(await within(confirm).findByText('That is not an email address.')).toBeInTheDocument()
    expect(screen.queryByRole('listitem', { name: 'jane@example.com' })).not.toBeInTheDocument()
  })

  it("erasing a former member's workspace names them before anything is deleted", async () => {
    serve({ erasures: [SAM] })
    const post = vi.spyOn(client, 'post').mockResolvedValue({ data: {} } as never)
    renderTab()
    const dialog = await newRequest(/Erase a former member/)
    await chooseOption(await within(dialog).findByRole('combobox', { name: 'Whose workspace' }), 'Sam Rivera')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }))

    const confirm = screen.getByRole('alertdialog', { name: "Erase Sam Rivera's workspace now?" })
    expect(confirm).toHaveTextContent('An export of their data is pending or ready')
    expect(post).not.toHaveBeenCalled()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Erase now' }))
    await waitFor(() => expect(post).toHaveBeenCalledWith('/portal/orgs/o1/members/u-sam/discard', { incarnation: 'i1' }))
    // Back on Data requests.
    expect(await screen.findByRole('link', { name: 'New request' })).toBeInTheDocument()
  })

  it('with nobody waiting to be erased, the erase kind says so and cannot continue', async () => {
    serve()
    renderTab()
    const dialog = await newRequest(/Erase a former member/)
    expect(await within(dialog).findByTestId('nothing-to-erase')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it("a former member's workspace export is a card: Download once ready, nothing while it is prepared", async () => {
    serve({
      erasures: [SAM, { ...SAM, producer: { kind: 'person', id: 'u-tom' }, name: 'Tom Becker', incarnation: 'i2' }],
      exports: [READY, { ...READY, export_id: 'e2', producer: { kind: 'person', id: 'u-tom' }, incarnation: 'i2', state: 'requested' }],
    })
    const get = vi.mocked(client.get)
    renderTab()

    const sam = await screen.findByRole('listitem', { name: 'Sam Rivera' })
    expect(within(sam).getByText('Ready')).toBeInTheDocument()
    const download = within(sam).getByRole('button', { name: 'Download the export for Sam Rivera' })
    expect(download.closest('.card-actions')).not.toBeNull()

    const tom = screen.getByRole('listitem', { name: 'Tom Becker' })
    expect(within(tom).getByText('Preparing')).toBeInTheDocument()
    expect(within(tom).queryByRole('button')).not.toBeInTheDocument()

    get.mockImplementationOnce(() => Promise.resolve({ data: new Blob(['zip']) } as never))
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    await userEvent.click(download)
    await waitFor(() => expect(get).toHaveBeenCalledWith('/portal/orgs/o1/exports/e1/download', { responseType: 'blob' }))
  })

  it('New request is a page under Activity & compliance › Data requests, keeping the organisation viewed', async () => {
    serve()
    const router = renderTab('/compliance?tab=data-requests&org=o1')

    await newRequest()
    expect(screen.getByRole('heading', { level: 1, name: 'New data request' })).toBeInTheDocument()
    const crumbs = within(screen.getByRole('navigation', { name: 'Breadcrumbs' }))
    expect(crumbs.getByRole('link', { name: 'Activity & compliance' })).toHaveAttribute('href', '/compliance')
    expect(crumbs.getByRole('link', { name: 'Data requests' })).toHaveAttribute('href', '/compliance?tab=data-requests&org=o1')
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/compliance?tab=data-requests&org=o1')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(router.state.location.search).toBe('?tab=data-requests&org=o1'))
  })

  it('?kind= opens on that kind', async () => {
    serve()
    renderTab('/compliance/requests/new?kind=redact')

    expect(await screen.findByRole('radio', { name: /Redact a person/ })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument()
  })

  it('opens straight after Retention, which keeps the same list of erasures', async () => {
    serve({ erasures: [SAM], exports: [READY] })
    renderTab('/compliance?tab=retention')
    await screen.findByRole('table', { name: 'Scheduled for deletion' })

    await userEvent.click(screen.getByRole('button', { name: 'Data requests' }))

    // The export's card is named from the erasures Retention already read.
    expect(await screen.findByRole('listitem', { name: 'Sam Rivera' })).toBeInTheDocument()
  })
})
