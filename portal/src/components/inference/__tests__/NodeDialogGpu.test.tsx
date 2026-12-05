/**
 * Adding your own GPU server: paste its address, press Check, pick from what
 * it actually serves. Everything it listed is kept with the connection, so
 * the models left out can be switched on later from its page.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { NodeDialog } from '../NodeDialog'

describe('Adding a node', () => {
  /**
   * The flow: paste an address, press Check, pick from what the node
   * actually serves. Typing model ids by hand is how you end up with a
   * node that is never selected — a mistyped id does not error, it simply
   * never matches a request — and LoRA adapter names are whatever the
   * operator passed to --lora-modules.
   */
  function discovers(payload: object) {
    server.use(http.post('/v1/portal/inference/nodes/discover', () => HttpResponse.json(payload)))
  }

  async function openAndCheck(url = 'http://gpu-rack-01.internal:8000/v1') {
    const user = userEvent.setup()
    renderWithProviders(<NodeDialog onClose={vi.fn()} forOrganisation />)
    await user.type(await screen.findByPlaceholderText(/gpu-rack-01.internal/i), url)
    await user.click(screen.getByRole('button', { name: /^check$/i }))
    return user
  }

  test('the model list comes from the node, not from typing', async () => {
    discovers({ reachable: true, models: ['base-27b'], detail: null, latency_ms: 9, needs_credentials: false })

    await openAndCheck()

    expect(await screen.findByRole('checkbox', { name: 'base-27b' })).toBeInTheDocument()
  })

  test('every model the server listed is sent, the picked ones as its models', async () => {
    discovers({ reachable: true, models: ['base-27b', 'sql-expert'], detail: null, latency_ms: 9, needs_credentials: false })
    const sent: Record<string, unknown>[] = []
    server.use(
      http.post('/v1/portal/inference/nodes', async ({ request }) => {
        sent.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({}, { status: 201 })
      }),
    )

    const user = await openAndCheck()
    // Everything listed starts picked: leaving one out still sends it as found.
    await user.click(await screen.findByRole('checkbox', { name: 'sql-expert' }))
    await user.clear(screen.getByRole('textbox', { name: /^name/i }))
    await user.type(screen.getByRole('textbox', { name: /^name/i }), 'gpu-rack')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^add connection$/i }))

    await waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toMatchObject({ models: ['base-27b'], discovered_models: ['base-27b', 'sql-expert'] })
    expect(sent[0]).toMatchObject({ max_concurrent: 64, multimodal: false })
  })

  test('LoRA adapters are offered alongside the base model', async () => {
    // One GPU, three selectable ids. They share weights and the KV cache,
    // which is why they are one node rather than three.
    discovers({
      reachable: true,
      models: ['base-27b', 'sql-expert', 'docs-writer'],
      detail: null,
      latency_ms: 9,
      needs_credentials: false,
    })

    await openAndCheck()

    expect(await screen.findByRole('checkbox', { name: 'sql-expert' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'docs-writer' })).toBeInTheDocument()
    expect(screen.getByText(/3 models/i)).toBeInTheDocument()
  })

  test('a name is suggested from the address', async () => {
    discovers({ reachable: true, models: ['base-27b'], detail: null, latency_ms: 9, needs_credentials: false })

    await openAndCheck()

    await screen.findByRole('checkbox', { name: 'base-27b' })
    expect(screen.getByDisplayValue('gpu-rack-01')).toBeInTheDocument()
  })

  test('a token-protected node says so instead of "0 models"', async () => {
    // The likely first result of pasting a vLLM node started with
    // --api-key: it protects /v1, and /v1/models is what we ask for.
    // Before this, the dialog reported "Reachable — 0 models", which
    // reads as a node serving nothing.
    discovers({
      reachable: true,
      models: [],
      detail: 'The node rejected our credentials',
      latency_ms: 6,
      needs_credentials: true,
    })

    await openAndCheck()

    expect(await screen.findByText(/wants a token/i)).toBeInTheDocument()
    expect(screen.queryByText(/0 models/i)).not.toBeInTheDocument()
  })

  test('an unreachable address says so and still allows adding', async () => {
    // A node being brought up should be addable before it answers.
    discovers({ reachable: false, models: [], detail: 'No response within 3s', latency_ms: null, needs_credentials: false })

    await openAndCheck('http://not-up-yet.internal:8000/v1')

    expect(await screen.findByText(/did not answer/i)).toBeInTheDocument()
    expect(screen.getByText(/No response within 3s/)).toBeInTheDocument()
  })

  test('nothing can be added before the address has been checked', async () => {
    // Every field below depends on what the node said.
    renderWithProviders(<NodeDialog onClose={vi.fn()} forOrganisation />)
    const user = userEvent.setup()

    // Add is never greyed out: pressing it says what is missing and sends nothing.
    let posted = false
    server.use(http.post('/v1/portal/inference/nodes', () => { posted = true; return HttpResponse.json({}) }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^add connection$/i }))
    expect(await screen.findByText('Check the node first, to see which models it serves.')).toBeInTheDocument()
    expect(posted).toBe(false)
  })
})


