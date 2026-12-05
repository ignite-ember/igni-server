/**
 * A model's usage budget, on the model's own page: its organisation's
 * admins (and a super admin working in that organisation) set it per day
 * and per month, in tokens and requests, each number saving as it is left,
 * like the page's other settings. It shows this period's use and when it
 * resets; an empty field is no limit. Nobody else is shown it.
 */
import { delay, http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, test } from 'vitest'

import type { ModelBudget, ModelBudgetChange, PinnedNode } from '../../types'
import { ModelSettingsPage } from '../ModelSettingsPage'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'

const STORED: PinnedNode = {
  node_id: 'gpu-01',
  name: 'GPU one',
  base_url: 'http://gpu-01.internal:8000/v1',
  models: ['legal-review', 'org/model:v2'],
  discovered_models: ['legal-review', 'org/model:v2'],
  max_concurrent: 8,
  multimodal: false,
  max_output_tokens: 64000,
  model_settings: [],
  enabled: true,
  has_api_key: true,
  kind: 'openai',
  region: null,
  project: null,
  model_ids: {},
  auth: 'api_key',
  auth_settings: {},
  has_credential: false,
  scope: 'organization',
  owner_org_id: 'org-a',
}

const DAY_TOKENS: ModelBudget = {
  model: 'legal-review',
  period: 'day',
  max_tokens: 10000,
  max_requests: null,
  used_tokens: 6200,
  used_requests: 31,
  resets_at: '2026-12-05T00:00:00Z',
  updated_by: 'ada@acme.com',
  updated_at: '2026-12-03T10:00:00Z',
}

function renderPage(model = 'legal-review', search = '') {
  return renderWithProviders(
    <Routes>
      <Route path="/inference/nodes/:nodeId/models/:model" element={<ModelSettingsPage />} />
    </Routes>,
    { route: `/inference/nodes/gpu-01/models/${encodeURIComponent(model)}${search}` },
  )
}

function signedInAs(me: Record<string, unknown>) {
  server.use(
    http.get('/v1/portal/me', () =>
      HttpResponse.json({
        user_id: 'u',
        role: 'admin',
        org_id: 'org-a',
        org_display_name: 'Acme',
        organizations: [{ id: 'org-a', display_name: 'Acme' }],
        ...me,
      }),
    ),
  )
}

function serveConnection(nodes: unknown[] = []) {
  server.use(
    http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json(STORED)),
    http.get('/v1/portal/inference', () =>
      HttpResponse.json({
        nodes,
        total_in_flight: 0,
        total_capacity: 0,
        utilization: 0,
        registration_enabled: false,
        heartbeat_interval_seconds: 60,
      }),
    ),
  )
}

/** The organisation's budgets as a server holds them: GET reads them, each PATCH changes one, as the API does. */
function serveBudgets(orgId = 'org-a', start: ModelBudget[] = []) {
  let held = [...start]
  const sent: ModelBudgetChange[] = []
  const reads: string[] = []
  server.use(
    http.get(`/v1/portal/orgs/${orgId}/model-budgets`, () => {
      reads.push(orgId)
      return HttpResponse.json({ org_id: orgId, budgets: held, updated_by: null, updated_at: null })
    }),
    http.patch(`/v1/portal/orgs/${orgId}/model-budgets`, async ({ request }) => {
      const change = (await request.json()) as ModelBudgetChange
      sent.push(change)
      const was = held.find((b) => b.model === change.model && b.period === change.period)
      const next: ModelBudget = {
        model: change.model,
        period: change.period,
        max_tokens: 'max_tokens' in change ? (change.max_tokens ?? null) : (was?.max_tokens ?? null),
        max_requests: 'max_requests' in change ? (change.max_requests ?? null) : (was?.max_requests ?? null),
        used_tokens: was?.used_tokens ?? 0,
        used_requests: was?.used_requests ?? 0,
        resets_at: change.period === 'day' ? '2026-12-05T00:00:00Z' : '2027-01-01T00:00:00Z',
        updated_by: 'boss@acme.com',
        updated_at: '2026-12-04T12:00:00Z',
      }
      held = held.filter((b) => b !== was)
      if (next.max_tokens !== null || next.max_requests !== null) held.push(next)
      return HttpResponse.json({ org_id: orgId, budgets: held, updated_by: 'boss@acme.com', updated_at: next.updated_at })
    }),
  )
  return { sent, reads }
}

/** The section once the budget is in. */
async function section() {
  await screen.findByRole('spinbutton', { name: 'Tokens per day' })
  return screen.getByRole('region', { name: 'Usage budget' })
}

describe("A model's usage budget, for its organisation's admin", () => {
  beforeEach(() => {
    signedInAs({ is_super_admin: false })
    serveConnection()
  })

  test("shows this period's use against it, when it resets, and says empty is no limit", async () => {
    serveBudgets('org-a', [DAY_TOKENS])
    renderPage()

    const budget = await section()
    expect(within(budget).getByText(/The most Acme may use this model in a calendar day or month \(UTC\)/)).toBeInTheDocument()
    expect(within(budget).getByText(/Every request for it counts — from the organisation's people, apps and spaces, on every connection that serves it, not only this one/)).toBeInTheDocument()
    expect(within(budget).getByText(/An empty field is no limit/)).toBeInTheDocument()
    expect(await within(budget).findByRole('spinbutton', { name: 'Tokens per day' })).toHaveValue(10000)
    const used = within(budget).getByRole('progressbar', { name: 'Used today: 6,200 of 10,000' })
    expect(used).toHaveAttribute('aria-valuenow', '62')
    expect(within(budget).getByText('Resets at midnight UTC.')).toBeInTheDocument()
    for (const empty of ['Requests per day', 'Tokens per month', 'Requests per month']) {
      const field = within(budget).getByRole('spinbutton', { name: empty })
      expect(field).toHaveValue(null)
      expect(field).toHaveAttribute('placeholder', 'No limit')
    }
    expect(within(budget).getAllByText('No limit.')).toHaveLength(3)
    expect(within(budget).getByText(/Last changed by ada@acme.com, 3 Dec 2026\./)).toBeInTheDocument()
    expect(within(budget).queryByRole('alert')).toBeNull()
  })

  test('a number saves when left or on Enter, sending only that limit, and its meter appears', async () => {
    const { sent } = serveBudgets('org-a', [DAY_TOKENS])
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Requests per month' }), '500')
    expect(sent).toHaveLength(0)
    await user.tab()
    await waitFor(() => expect(sent).toEqual([{ model: 'legal-review', period: 'month', max_requests: 500 }]))
    expect(await within(budget).findByText('Saved')).toBeInTheDocument()
    expect(await within(budget).findByRole('progressbar', { name: 'Used this month: 0 of 500' })).toBeInTheDocument()
    expect(within(budget).getByText('Resets on 1 January (UTC).')).toBeInTheDocument()

    await user.clear(within(budget).getByRole('spinbutton', { name: 'Tokens per day' }))
    await user.type(within(budget).getByRole('spinbutton', { name: 'Tokens per day' }), '20000{Enter}')
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ model: 'legal-review', period: 'day', max_tokens: 20000 })
    expect(await within(budget).findByRole('progressbar', { name: 'Used today: 6,200 of 20,000' })).toBeInTheDocument()
  })

  test('leaving a number unchanged sends nothing', async () => {
    const { sent } = serveBudgets('org-a', [DAY_TOKENS])
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.click(await within(budget).findByRole('spinbutton', { name: 'Tokens per day' }))
    await user.tab()
    await user.click(within(budget).getByRole('spinbutton', { name: 'Requests per day' }))
    await user.tab()

    expect(sent).toHaveLength(0)
  })

  test('a limit is removed by its button or by emptying it, and then says no limit', async () => {
    const { sent } = serveBudgets('org-a', [{ ...DAY_TOKENS, max_requests: 40 }])
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.click(await within(budget).findByRole('button', { name: 'Remove the limit on tokens per day' }))
    await waitFor(() => expect(sent).toEqual([{ model: 'legal-review', period: 'day', max_tokens: null }]))
    expect(within(budget).getByRole('spinbutton', { name: 'Tokens per day' })).toHaveValue(null)
    expect(await within(budget).findByText('Saved')).toBeInTheDocument()

    await user.clear(within(budget).getByRole('spinbutton', { name: 'Requests per day' }))
    await user.tab()
    await waitFor(() => expect(sent).toHaveLength(2))
    expect(sent[1]).toEqual({ model: 'legal-review', period: 'day', max_requests: null })
    await waitFor(() => expect(within(budget).getAllByText('No limit.')).toHaveLength(4))
    expect(within(budget).queryByRole('progressbar')).toBeNull()
  })

  test.each([
    ['0', 'A whole number of at least 1, or empty for no limit.'],
    ['2.5', 'A whole number of at least 1, or empty for no limit.'],
    ['3000000000', 'At most 2,147,483,647.'],
  ])('%s is not sent, and the field says why', async (typed, why) => {
    const { sent } = serveBudgets()
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Requests per day' }), `${typed}{Enter}`)

    expect(await within(budget).findByRole('alert')).toHaveTextContent(why)
    expect(sent).toHaveLength(0)
    expect(within(budget).getByRole('spinbutton', { name: 'Requests per day' })).toHaveValue(Number(typed))
  })

  test('"Saved" stays with the field that saved, not one refused just after', async () => {
    serveBudgets()
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Requests per day' }), '5{Enter}')
    expect(await within(budget).findByText('Saved')).toBeInTheDocument()
    await user.type(within(budget).getByRole('spinbutton', { name: 'Tokens per month' }), '0{Enter}')

    const refused = within(budget).getByRole('spinbutton', { name: 'Tokens per month' }).closest('.setting-row') as HTMLElement
    expect(within(refused).getByRole('alert')).toHaveTextContent('A whole number of at least 1')
    expect(within(refused).queryByText('Saved')).toBeNull()
    const kept = within(budget).getByRole('spinbutton', { name: 'Requests per day' }).closest('.setting-row') as HTMLElement
    expect(within(kept).getByText('Saved')).toBeInTheDocument()
  })

  test("a refusal is said at the field, which keeps what was typed", async () => {
    serveBudgets()
    server.use(
      http.patch('/v1/portal/orgs/org-a/model-budgets', () =>
        HttpResponse.json({ detail: 'Only an admin of this organisation, or a super admin' }, { status: 403 }),
      ),
    )
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Tokens per month' }), '900{Enter}')

    expect(await within(budget).findByRole('alert')).toHaveTextContent('Only an admin of this organisation, or a super admin')
    expect(within(budget).getByRole('spinbutton', { name: 'Tokens per month' })).toHaveValue(900)
    expect(within(budget).queryByText('Saved')).toBeNull()
  })

  test('a spent budget says requests are refused, and until when', async () => {
    serveBudgets('org-a', [{ ...DAY_TOKENS, used_tokens: 10400 }])
    renderPage()
    const budget = await section()

    expect(
      await within(budget).findByText("Acme has used today's budget for legal-review. Requests for it are refused until midnight UTC."),
    ).toBeInTheDocument()
    expect(within(budget).getByRole('progressbar', { name: 'Used today: 10,400 of 10,000' })).toHaveAttribute('aria-valuenow', '100')
  })

  test("a model id with '/' and ':' is sent whole in the body", async () => {
    const { sent } = serveBudgets()
    renderPage('org/model:v2')
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Requests per day' }), '7{Enter}')

    await waitFor(() => expect(sent).toEqual([{ model: 'org/model:v2', period: 'day', max_requests: 7 }]))
  })

  test('two numbers changed one after the other are both kept', async () => {
    const { sent } = serveBudgets()
    server.use(
      http.patch('/v1/portal/orgs/org-a/model-budgets', async () => {
        await delay(60)
        return undefined
      }),
    )
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    await user.type(await within(budget).findByRole('spinbutton', { name: 'Tokens per day' }), '100{Enter}')
    await user.type(within(budget).getByRole('spinbutton', { name: 'Requests per day' }), '5{Enter}')

    await waitFor(() => expect(sent).toHaveLength(2))
    expect(await within(budget).findByRole('progressbar', { name: 'Used today: 0 of 5' })).toBeInTheDocument()
    expect(within(budget).getByRole('progressbar', { name: 'Used today: 0 of 100' })).toBeInTheDocument()
  })
})

describe('A super admin working in another organisation', () => {
  test("sets that organisation's budget, named, not their own", async () => {
    signedInAs({ is_super_admin: true, role: 'member' })
    serveConnection()
    server.use(
      http.get('/v1/portal/inference/overview', () =>
        HttpResponse.json({ deployment: [], organisations: [{ org_id: 'org-b', name: 'Beta', connections: [] }] }),
      ),
    )
    const own = serveBudgets('org-a')
    const theirs = serveBudgets('org-b')
    renderPage('legal-review', '?org=org-b')
    const user = userEvent.setup()
    const budget = await section()

    expect(await within(budget).findByText(/The most Beta may use this model/)).toBeInTheDocument()
    await user.type(within(budget).getByRole('spinbutton', { name: 'Requests per day' }), '3{Enter}')

    await waitFor(() => expect(theirs.sent).toEqual([{ model: 'legal-review', period: 'day', max_requests: 3 }]))
    expect(own.sent).toEqual([])
    expect(own.reads).toEqual([])
  })
})

describe('Nobody else', () => {
  test('a member is not shown the budget, and it is not asked for', async () => {
    signedInAs({ is_super_admin: false, role: 'member' })
    serveConnection()
    const { reads } = serveBudgets()
    renderPage()

    expect(await screen.findByRole('heading', { level: 1, name: 'legal-review' })).toBeInTheDocument()
    expect(await screen.findByText('Max output tokens')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Usage budget' })).toBeNull()
    expect(reads).toEqual([])
  })

  test('a server that refuses to show it leaves the page without the section', async () => {
    signedInAs({ is_super_admin: false })
    serveConnection()
    server.use(http.get('/v1/portal/orgs/org-a/model-budgets', () => HttpResponse.json({ detail: 'No' }, { status: 403 })))
    renderPage()

    expect(await screen.findByRole('spinbutton', { name: 'Max output tokens' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText('Checking the budget…')).toBeNull())
    expect(screen.queryByRole('region', { name: 'Usage budget' })).toBeNull()
  })
})

describe('A model on a connection set outside the portal', () => {
  test('still has its usage budget, below where the connection is defined', async () => {
    signedInAs({ is_super_admin: false })
    server.use(
      http.get('/v1/portal/inference/nodes/gpu-01', () => HttpResponse.json({ detail: 'No' }, { status: 404 })),
      http.get('/v1/portal/inference', () =>
        HttpResponse.json({
          nodes: [{ id: 'gpu-01', name: 'GPU one', models: ['legal-review'], source: 'static', health: { state: 'healthy' } }],
          total_in_flight: 0,
          total_capacity: 0,
          utilization: 0,
          registration_enabled: false,
          heartbeat_interval_seconds: 60,
        }),
      ),
    )
    const { sent } = serveBudgets()
    renderPage()
    const user = userEvent.setup()
    const budget = await section()

    expect(screen.getByText(/This connection's own settings for the model cannot be changed here/)).toBeInTheDocument()
    await user.type(within(budget).getByRole('spinbutton', { name: 'Tokens per month' }), '1000{Enter}')
    await waitFor(() => expect(sent).toEqual([{ model: 'legal-review', period: 'month', max_tokens: 1000 }]))
  })
})
