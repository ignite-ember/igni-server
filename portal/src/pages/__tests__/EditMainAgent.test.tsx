/**
 * The group's main agent in the entry editor: listed as "igni (main)",
 * never deleted, reset to default, and the agents it may call chosen here.
 */

import { afterEach, describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'

import { agentNameOf, entryLabel, mainFirst } from '../../components/group/entryDescription'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { EditEntryPage } from '../EditEntryPage'

afterEach(() => {
  cleanup()
  server.resetHandlers()
})

const BASE = {
  group_id: 'g-1',
  kind: 'agents',
  content_type: 'markdown',
  enabled: true,
  source_url: null,
  source_ref: null,
  source_subdir: null,
  model: null,
  created_by_user_id: 'demo-user-001',
  created_at: '2026-01-10T00:00:00Z',
  updated_at: '2026-01-10T00:00:00Z',
}

const MAIN = {
  ...BASE,
  id: 'main-1',
  entry_name: 'igni',
  content: '---\nname: igni\ndescription: The main agent.\n---\n<!-- section:identity -->\nYou are igni.\n',
  is_main: true,
  agents: null,
}
const REVIEWER = { ...BASE, id: 'rev-1', entry_name: 'reviewer', content: '---\nname: reviewer\n---\nReviews.', is_main: false, agents: null }
const WRITER = { ...BASE, id: 'wri-1', entry_name: 'writer', content: '---\nname: scribe\n---\nWrites.', is_main: false, agents: null }

function renderEditor(
  entryId: string,
  onPatch?: (body: Record<string, unknown>) => void,
  onReset?: () => void,
  entries: object[] = [MAIN, REVIEWER, WRITER],
) {
  server.use(
    http.get('/v1/portal/groups/g-1/entries', () => HttpResponse.json({ entries, total: entries.length })),
    http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: ['igni-1.0-27b'] })),
    http.get('/v1/portal/agent-tools', () => HttpResponse.json({ tools: [] })),
    http.patch('/v1/portal/groups/g-1/entries/:entryId', async ({ request }) => {
      onPatch?.((await request.json()) as Record<string, unknown>)
      return HttpResponse.json({ entries: [MAIN, REVIEWER, WRITER], total: 3 })
    }),
    http.post('/v1/portal/groups/g-1/entries/:entryId/reset', () => {
      onReset?.()
      return HttpResponse.json({ entries: [MAIN, REVIEWER, WRITER], total: 3 })
    }),
  )
  renderWithProviders(
    <Routes>
      <Route path="/groups/:id/entries/:entryId/edit" element={<EditEntryPage />} />
      <Route path="/groups/:id" element={<div data-testid="landed">landed</div>} />
    </Routes>,
    { route: `/groups/g-1/entries/${entryId}/edit` },
  )
}

describe('the main agent in the editor', () => {
  test('is called igni (main), and offers reset to default instead of delete', async () => {
    let reset = false
    const user = userEvent.setup()
    renderEditor('main-1', undefined, () => {
      reset = true
    })

    await screen.findByRole('heading', { level: 1, name: 'igni (main)' })
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Reset to default' }))

    await waitFor(() => expect(reset).toBe(true))
    expect(await screen.findByTestId('landed')).toBeInTheDocument()
  })

  test('calls every agent until some are chosen, and saves the ones chosen', async () => {
    let patched: Record<string, unknown> | null = null
    const user = userEvent.setup()
    renderEditor('main-1', (body) => {
      patched = body
    })

    const every = await screen.findByRole('switch', { name: 'Every agent in the group' })
    expect(every).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('switch', { name: 'Calls reviewer' })).not.toBeInTheDocument()

    await user.click(every)
    // By the name each loads under: the writer entry declares `name: scribe`.
    expect(screen.getByRole('switch', { name: 'Calls scribe' })).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByRole('switch', { name: 'Calls reviewer' }))
    await user.click(screen.getByRole('button', { name: 'Save entry' }))

    await waitFor(() => expect(patched).not.toBeNull())
    expect(patched!.agents).toEqual(['scribe'])
    expect(patched!.model).toBe('')
  })

  test('sends null again when every agent is switched back on', async () => {
    let patched: Record<string, unknown> | null = null
    const user = userEvent.setup()
    renderEditor(
      'main-1',
      (body) => {
        patched = body
      },
      undefined,
      [{ ...MAIN, agents: ['reviewer'] }, REVIEWER, WRITER],
    )

    const every = await screen.findByRole('switch', { name: 'Every agent in the group' })
    expect(every).toHaveAttribute('aria-checked', 'false')
    await user.click(every)
    await user.click(screen.getByRole('button', { name: 'Save entry' }))

    await waitFor(() => expect(patched).not.toBeNull())
    expect(patched!.agents).toBeNull()
  })
})

describe('any other agent in the editor', () => {
  test('keeps delete, has no reset and names no agents to call', async () => {
    let patched: Record<string, unknown> | null = null
    const user = userEvent.setup()
    renderEditor('rev-1', (body) => {
      patched = body
    })

    await screen.findByRole('heading', { level: 1, name: 'reviewer' })
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reset to default' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Every agent in the group' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Save entry' }))
    await waitFor(() => expect(patched).not.toBeNull())
    expect('agents' in patched!).toBe(false)
  })
})

describe('the helpers', () => {
  test('the main agent comes first and says it is the main one', () => {
    expect(mainFirst([REVIEWER, MAIN, WRITER]).map(entryLabel)).toEqual(['igni (main)', 'reviewer', 'writer'])
  })

  test('an agent is named as it loads', () => {
    expect([MAIN, REVIEWER, WRITER].map(agentNameOf)).toEqual(['igni', 'reviewer', 'scribe'])
    expect(agentNameOf({ entry_name: 'bare', content: 'No front matter.' })).toBe('bare')
  })
})
