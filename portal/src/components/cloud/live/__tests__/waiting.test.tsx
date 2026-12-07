/**
 * Cloud workspaces · Usage · Now › Waiting for room, from the contract's
 * `waiting` example as the server passes it on: one row per start (the name,
 * why, how long, its place, about when only when known), the node's sentence
 * under Details for a super admin only, the empty state, and the summary.
 */
import { screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { liveWith, orgWaiters } from '../../../../test/contract/capacity'
import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import { LiveNow } from '../LiveNow'
import type { CloudLive } from '../types'
import { useCloudLive } from '../useCloudLive'

const URL = '/v1/portal/orgs/org-1/cloud-live'

function Now() {
  return <LiveNow query={useCloudLive('org-1')} />
}

function serve(live: CloudLive) {
  server.use(http.get(URL, () => HttpResponse.json(live)))
}

async function list() {
  return within(await screen.findByRole('region', { name: 'Waiting for room' }))
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-07T10:00:05Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Waiting for room', () => {
  test("one row each, oldest first: the name, why, how long and its place", async () => {
    serve(liveWith(orgWaiters('org_a', false)))
    renderWithProviders(<Now />)
    const l = await list()
    const rows = l.getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Nightly reports', 'Review bot · PR 41'])
    const nightly = within(rows[0])
    expect(nightly.getByText("Your organisation's limit of 10 is reached")).toBeInTheDocument()
    expect(nightly.getByText('waiting 2 min')).toBeInTheDocument()
    expect(nightly.getByText('4th in line')).toBeInTheDocument()
    // No history yet: the place alone.
    expect(nightly.queryByText(/^about/)).not.toBeInTheDocument()
    const review = within(rows[1])
    expect(review.getByText("This app's limit of 2 is reached")).toBeInTheDocument()
    expect(review.getByText('1st in line')).toBeInTheDocument()
    expect(review.getByText('about a minute')).toBeInTheDocument()
  })

  test('each fact is its own, never a comma-joined list', async () => {
    serve(liveWith(orgWaiters('org_a', false)))
    renderWithProviders(<Now />)
    const [row] = (await list()).getAllByRole('listitem')
    const facts = row.querySelector('.live-waiting-facts')!
    expect([...facts.children].map((c) => c.textContent)).toEqual(['waiting 2 min', '4th in line'])
    expect(row.textContent).not.toMatch(/, /)
  })

  test("the servers are full: a super admin sees the node's sentence under Details", async () => {
    serve(liveWith(orgWaiters('org_b', true)))
    renderWithProviders(<Now />)
    const [row] = (await list()).getAllByRole('listitem')
    const r = within(row)
    expect(r.getByText('The servers are full right now')).toBeInTheDocument()
    expect(r.getByText('Details')).toBeInTheDocument()
    expect(r.getByText(/^n-2: insufficient host memory/)).toBeInTheDocument()
  })

  test('an org admin gets no Details: the server keeps the node to super admins', async () => {
    serve(liveWith(orgWaiters('org_b', false)))
    renderWithProviders(<Now />)
    const [row] = (await list()).getAllByRole('listitem')
    expect(within(row).getByText('The servers are full right now')).toBeInTheDocument()
    expect(within(row).queryByText('Details')).not.toBeInTheDocument()
    expect(row.textContent).not.toMatch(/MiB|insufficient/)
  })

  test('a gateway that sends no priority or level is still listed', async () => {
    const [w] = orgWaiters('org_a', false)
    serve(liveWith([{ ...w, priority: null, level: null }]))
    renderWithProviders(<Now />)
    const [row] = (await list()).getAllByRole('listitem')
    expect(within(row).getByText("Your organisation's limit of 10 is reached")).toBeInTheDocument()
    expect(within(row).getByText('4th in line')).toBeInTheDocument()
  })

  test("a profile's limit, and a reason this portal does not know", async () => {
    const [w] = orgWaiters('org_a', false)
    serve(liveWith([{ ...w, reason: 'profile_limit', limit: 3 }, { ...w, producer_id: 'x', name: 'Other', reason: 'gpu_limit', detail_text: null }]))
    renderWithProviders(<Now />)
    const l = await list()
    expect(l.getByText("This profile's limit of 3 is reached")).toBeInTheDocument()
    expect(within(l.getByRole('listitem', { name: 'Other' })).getByText('Waiting for room')).toBeInTheDocument()
  })

  test('nothing waiting: the empty state says what fills it', async () => {
    serve(liveWith([]))
    renderWithProviders(<Now />)
    const l = await list()
    expect(l.getByText('Nothing is waiting. When more start than your limits allow, they wait here in order.')).toBeInTheDocument()
    expect(l.queryByRole('listitem')).not.toBeInTheDocument()
  })

  test('the summary gains how many wait; a stale snapshot shows a dash', async () => {
    serve(liveWith(orgWaiters('org_a', false)))
    const { unmount } = renderWithProviders(<Now />)
    await list()
    const stat = screen.getByText('Waiting').closest('.live-stat')!
    expect(within(stat as HTMLElement).getByText('2')).toBeInTheDocument()
    unmount()
    serve(liveWith(orgWaiters('org_a', false), { stale: true }))
    renderWithProviders(<Now />)
    await list()
    const stale = screen.getByText('Waiting').closest('.live-stat')!
    expect(within(stale as HTMLElement).getByText('—')).toBeInTheDocument()
  })

  test('a server before running limits: no list and no count', async () => {
    serve(liveWith([]))
    const { unmount } = renderWithProviders(<Now />)
    await list()
    expect(screen.getByText('Waiting')).toBeInTheDocument()
    unmount()
    serve(liveWith(undefined))
    renderWithProviders(<Now />)
    await screen.findByRole('group', { name: 'Workspaces' })
    expect(screen.queryByRole('region', { name: 'Waiting for room' })).not.toBeInTheDocument()
    expect(screen.queryByText('Waiting')).not.toBeInTheDocument()
  })
})
