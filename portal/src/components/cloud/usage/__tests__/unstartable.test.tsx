/**
 * Cloud workspaces · Usage: the suspended workspaces that will not start.
 *
 * The live view lists them by image, with the node for a super admin; the
 * tab says so in one sentence each, in an attention callout above Now, and
 * says nothing at all when there are none.
 */
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'

import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import type { CloudLive, UnstartableWorkspaces } from '../../live/types'
import { unstartableSentence, unstartableSentences } from '../unstartable'
import { UsageTab } from '../UsageTab'

const LIVE = '/v1/portal/orgs/org-1/cloud-live'
const USAGE = '/v1/portal/orgs/org-1/cloud-usage'

const MANY = '2 suspended workspaces need image 0.1.17, which is not kept on their server: they will not start.'
const ONE = '1 suspended workspace needs image 0.1.17, which is not kept on its server: it will not start.'
const SUPER_MANY = '2 suspended workspaces on node fleet-2 need image 0.1.17, which is not kept there: they will not start.'
const SUPER_ONE = '1 suspended workspace on node fleet-2 needs image 0.1.17, which is not kept there: it will not start.'
const SUPER_OTHER = '1 suspended workspace on node fleet-1 needs image 0.1.16, which is not kept there: it will not start.'

/** A live view with nothing in it but the figures the tab needs. */
function snapshot(unstartable?: UnstartableWorkspaces[]): CloudLive {
  return {
    reported_at: '2026-12-09T10:00:00Z',
    stale: false,
    interval_s: 5,
    summary: { awake: 0, producers_total: 0, memory_used_mib: 0, memory_capacity_mib: null, awake_seconds_today: 0 },
    producers: [],
    ...(unstartable ? { unstartable } : {}),
  }
}

/** Serves a live view whose unstartable entries are `unstartable`, and an empty history. */
function serve(unstartable?: UnstartableWorkspaces[]): void {
  const history = { start: '2026-12-09T09:45:00Z', end: '2026-12-09T10:00:00Z', step_s: 300, resolution_s: 60, times: [], figures: ['cpu', 'memory'], vms: [], nodes: [] }
  server.use(
    http.get(LIVE, () => HttpResponse.json(snapshot(unstartable))),
    http.get(USAGE, () => HttpResponse.json(history)),
    http.get('/v1/portal/orgs/org-1/vm-events', () => HttpResponse.json({ events: [] })),
    http.get('/v1/portal/orgs/org-1/keep-awake', () => HttpResponse.json({ workspaces: [], max_keep_awake_s: 0 })),
  )
}

/** The attention callouts on the tab, as the text each holds. */
function attention(): string[] {
  return [...document.querySelectorAll('.callout--attention')].map((el) => el.textContent ?? '')
}

describe('unstartableSentence', () => {
  test('several workspaces on a server that keeps nothing of their image', () => {
    expect(unstartableSentence({ node_id: null, image: '0.1.17', count: 2 })).toBe(MANY)
  })

  test('one workspace', () => {
    expect(unstartableSentence({ node_id: null, image: '0.1.17', count: 1 })).toBe(ONE)
  })

  test('several workspaces on a node a super admin sees named', () => {
    expect(unstartableSentence({ node_id: 'fleet-2', image: '0.1.17', count: 2 })).toBe(SUPER_MANY)
  })

  test('one workspace on a node a super admin sees named', () => {
    expect(unstartableSentence({ node_id: 'fleet-2', image: '0.1.17', count: 1 })).toBe(SUPER_ONE)
  })

  test('nothing at all when the list is empty, or the server never sent one', () => {
    expect(unstartableSentences(snapshot([]))).toEqual([])
    expect(unstartableSentences(snapshot())).toEqual([])
    expect(unstartableSentences(undefined)).toEqual([])
  })

  test('one sentence per entry, in the order the server listed them', () => {
    const live = snapshot([
      { node_id: 'fleet-2', image: '0.1.17', count: 2 },
      { node_id: 'fleet-1', image: '0.1.16', count: 1 },
    ])
    expect(unstartableSentences(live)).toEqual([SUPER_MANY, SUPER_OTHER])
  })
})

describe('UsageTab · the workspaces that will not start', () => {
  test('an organisation admin is told, in a callout above Now', async () => {
    serve([
      { node_id: null, image: '0.1.17', count: 2 },
      { node_id: null, image: '0.1.16', count: 1 },
    ])
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await screen.findByText(MANY)).toBeInTheDocument()
    const other = '1 suspended workspace needs image 0.1.16, which is not kept on its server: it will not start.'
    expect(attention()).toEqual([`${MANY}${other}`])
    const now = screen.getByRole('region', { name: 'Now' })
    const callout = document.querySelector('.callout--attention') as HTMLElement
    expect(callout.compareDocumentPosition(now) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  test('one workspace is told in the singular', async () => {
    serve([{ node_id: null, image: '0.1.17', count: 1 }])
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await screen.findByText(ONE)).toBeInTheDocument()
    expect(screen.queryByText(MANY)).not.toBeInTheDocument()
  })

  test('a super admin is told which node', async () => {
    serve([{ node_id: 'fleet-2', image: '0.1.17', count: 2 }])
    renderWithProviders(<UsageTab orgId="org-1" />)

    expect(await screen.findByText(SUPER_MANY)).toBeInTheDocument()
    expect(screen.queryByText(MANY)).not.toBeInTheDocument()
  })

  test('an empty list leaves the tab as it was: no callout, no sentence', async () => {
    serve([])
    renderWithProviders(<UsageTab orgId="org-1" />)

    await screen.findByRole('region', { name: 'Now' })
    expect(attention()).toEqual([])
    expect(screen.queryByText(/suspended workspace/)).not.toBeInTheDocument()
  })

  test('a server that never sent the list says nothing either', async () => {
    serve()
    renderWithProviders(<UsageTab orgId="org-1" />)

    await screen.findByRole('region', { name: 'Now' })
    expect(attention()).toEqual([])
  })
})
