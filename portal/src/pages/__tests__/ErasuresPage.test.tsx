/**
 * Compliance › Retention: the retention period, what is scheduled for
 * deletion, holds, and deleting a former member's workspace now.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'
import { renderWithProviders } from '../../test/render'
import { Where } from '../../test/Where'
import { server } from '../../test/server'
import { ErasuresPage } from '../ErasuresPage'
import type { Erasure } from '../../types'

const ADA: Erasure = {
  producer: { kind: 'person', id: 'u-ada' },
  name: 'ada@acme.com',
  incarnation: 'm-1',
  removed_at: '2026-10-20T10:00:00Z',
  erase_at: '2026-11-19T10:00:00Z',
  state: 'scheduled',
  erased_at: null,
  legal_hold: false,
  exports: 0,
  discarded_by_user_id: null,
  discarded_at: null,
}
const BOT: Erasure = { ...ADA, producer: { kind: 'app', id: 'app-1' }, name: 'Review bot', incarnation: 'app-1', state: 'erasing' }
const OLD: Erasure = { ...BOT, producer: { kind: 'app', id: 'app-0' }, name: 'Old bot', incarnation: 'app-0', state: 'erased', erased_at: '2026-10-30T10:00:00Z' }
const HELD: Erasure = { ...ADA, producer: { kind: 'person', id: 'u-max' }, name: 'max@acme.com', state: 'held', erase_at: null, legal_hold: true }

function list(erasures: Erasure[]) {
  return http.get('/v1/portal/orgs/demo-org-001/erasures', () => HttpResponse.json({ org_id: 'demo-org-001', erasures }))
}

const RETENTION = { org_id: 'demo-org-001', removed_member_retention_days: 30, max_removed_member_retention_days: 90, updated_at: null }

function retention() {
  return http.get('/v1/portal/orgs/demo-org-001/retention', () => HttpResponse.json(RETENTION))
}

async function openMenu(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }))
  return screen.findByRole('menu')
}

describe('the schedule', () => {
  test('shows each state in plain words', async () => {
    server.use(list([ADA, BOT, OLD, HELD]), retention())
    renderWithProviders(<ErasuresPage />)

    expect(await screen.findByText('19 Nov 2026')).toBeInTheDocument()
    expect(screen.getByText('Deleting…')).toBeInTheDocument()
    expect(screen.getByText('Deleted 30 Oct 2026')).toBeInTheDocument()
    expect(screen.getByText('On hold')).toBeInTheDocument()
    expect(screen.getAllByText('Former member')).toHaveLength(2)
  })

  test('a scheduled former member can be held or deleted now; a held one only released', async () => {
    server.use(list([ADA, HELD]), retention())
    renderWithProviders(<ErasuresPage />)

    let menu = await openMenu('ada@acme.com')
    expect(within(menu).getByRole('menuitem', { name: 'Hold' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'Delete now' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: 'Release hold' })).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    menu = await openMenu('max@acme.com')
    expect(within(menu).getByRole('menuitem', { name: 'Release hold' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: 'Delete now' })).not.toBeInTheDocument()
  })

  test("a former member's space is theirs: deleted now under them, by its own id", async () => {
    let asked: unknown = null
    let member = ''
    const space: Erasure = { ...ADA, producer: { kind: 'space', id: 's-1' }, owner: { kind: 'person', id: 'u-ada' }, incarnation: 's-1' }
    server.use(
      list([space]),
      retention(),
      http.post('/v1/portal/orgs/demo-org-001/members/:id/discard', async ({ request, params }) => {
        member = String(params.id)
        asked = await request.json()
        return HttpResponse.json({ erasures: [] })
      }),
    )
    renderWithProviders(<ErasuresPage />)

    expect(await screen.findByText("A person's space")).toBeInTheDocument()
    const menu = await openMenu('ada@acme.com')
    expect(within(menu).queryByRole('menuitem', { name: 'Hold' })).not.toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete now' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete now' }))

    await waitFor(() => expect(asked).toEqual({ incarnation: 's-1' }))
    expect(member).toBe('u-ada')
  })

  test("the hold on a held space is its person's", async () => {
    const released: string[] = []
    const space: Erasure = { ...HELD, producer: { kind: 'space', id: 's-1' }, owner: { kind: 'person', id: 'u-max' }, incarnation: 's-1' }
    server.use(
      list([space]),
      retention(),
      http.delete('/v1/portal/orgs/demo-org-001/legal-holds/:id', ({ params }) => {
        released.push(String(params.id))
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<ErasuresPage />)

    await userEvent.click(within(await openMenu('max@acme.com')).getByRole('menuitem', { name: 'Release hold' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Release hold' }))

    await waitFor(() => expect(released).toEqual(['u-max']))
  })

  test('a workspace already being deleted offers nothing', async () => {
    server.use(list([BOT]), retention())
    renderWithProviders(<ErasuresPage />)
    await screen.findByText('Review bot')
    expect(screen.queryByRole('button', { name: 'Actions for Review bot' })).not.toBeInTheDocument()
  })

  test('deletes a former member now after the confirm', async () => {
    let sent: unknown = null
    server.use(
      list([ADA]),
      retention(),
      http.post('/v1/portal/orgs/demo-org-001/members/u-ada/discard', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json({ erasures: [{ ...ADA, state: 'erasing' }] })
      }),
    )
    renderWithProviders(<ErasuresPage />)
    await userEvent.click(within(await openMenu('ada@acme.com')).getByRole('menuitem', { name: 'Delete now' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(/cannot be recovered/)
    expect(dialog).not.toHaveTextContent(/ends the chance to take another/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete now' }))
    await expect.poll(() => sent).toEqual({ incarnation: 'm-1' })
  })

  test('warns that deleting ends the chance to export', async () => {
    server.use(list([{ ...ADA, exports: 1 }]), retention())
    renderWithProviders(<ErasuresPage />)
    await userEvent.click(within(await openMenu('ada@acme.com')).getByRole('menuitem', { name: 'Delete now' }))
    expect(await screen.findByText(/deleting now ends the chance to take another/)).toBeInTheDocument()
  })

  test("shows the server's refusal in the dialog", async () => {
    server.use(
      list([ADA]),
      retention(),
      http.post('/v1/portal/orgs/demo-org-001/members/u-ada/discard', () =>
        HttpResponse.json({ detail: 'A legal hold stands on this person here: Litigation 2026-17' }, { status: 409 }),
      ),
    )
    renderWithProviders(<ErasuresPage />)
    await userEvent.click(within(await openMenu('ada@acme.com')).getByRole('menuitem', { name: 'Delete now' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete now' }))
    expect(await screen.findByText(/A legal hold stands on this person here/)).toBeInTheDocument()
  })

  test('Hold opens a page of its own that asks why, keeping the organisation viewed', async () => {
    server.use(list([ADA]), retention())
    renderWithProviders(
      <Routes>
        <Route path="/compliance" element={<ErasuresPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { route: '/compliance?tab=retention&org=demo-org-001' },
    )

    await userEvent.click(within(await openMenu('ada@acme.com')).getByRole('menuitem', { name: 'Hold' }))

    expect(await screen.findByTestId('where')).toHaveTextContent('/compliance/retention/hold/person/u-ada?org=demo-org-001')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test("an app's hold goes to the app's endpoint, and releasing one asks first", async () => {
    let released = ''
    server.use(
      list([{ ...BOT, state: 'held', legal_hold: true }]),
      retention(),
      http.delete('/v1/portal/orgs/demo-org-001/legal-holds/apps/:appId', ({ params }) => {
        released = String(params.appId)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(<ErasuresPage />)
    await userEvent.click(within(await openMenu('Review bot')).getByRole('menuitem', { name: 'Release hold' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(released).toBe('')
    await userEvent.click(within(await openMenu('Review bot')).getByRole('menuitem', { name: 'Release hold' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Release hold' }))
    await expect.poll(() => released).toBe('app-1')
  })

  test('says so when nothing is scheduled', async () => {
    server.use(list([]), retention())
    renderWithProviders(<ErasuresPage />)
    expect(await screen.findByText('Nothing is scheduled for deletion')).toBeInTheDocument()
  })
})

describe('the retention period', () => {
  test('shows the period and the server cap, and saves a change with a tick', async () => {
    let body: unknown = null
    server.use(
      list([]),
      retention(),
      http.put('/v1/portal/orgs/demo-org-001/retention', async ({ request }) => {
        body = await request.json()
        return HttpResponse.json({ ...RETENTION, removed_member_retention_days: 60 })
      }),
    )
    renderWithProviders(<ErasuresPage />)
    const input = await screen.findByLabelText('Days to keep a workspace after someone leaves')
    expect(input).toHaveValue(30)
    expect(screen.getByText('Your server allows up to 90 days.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, '60')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await expect.poll(() => body).toEqual({ removed_member_retention_days: 60 })
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('more than the server allows is refused before sending', async () => {
    let calls = 0
    server.use(
      list([]),
      retention(),
      http.put('/v1/portal/orgs/demo-org-001/retention', () => {
        calls += 1
        return HttpResponse.json(RETENTION)
      }),
    )
    renderWithProviders(<ErasuresPage />)
    const input = await screen.findByLabelText('Days to keep a workspace after someone leaves')
    await userEvent.clear(input)
    await userEvent.type(input, '120')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('This server allows at most 90 days.')).toBeInTheDocument()
    expect(calls).toBe(0)
  })
})
