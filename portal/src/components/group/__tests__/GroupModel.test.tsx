/**
 * A group's model: a setting row that saves on change, offered only what a
 * pin can route to.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { GroupModel } from '../GroupModel'

function served(body: Record<string, unknown>) {
  server.use(http.get('/v1/portal/inference/models', () => HttpResponse.json(body)))
}

function recordPatches(answer: () => Response = () => HttpResponse.json({})) {
  const sent: unknown[] = []
  server.use(
    http.patch('/v1/portal/groups/g-1', async ({ request }) => {
      sent.push(await request.json())
      return answer()
    }),
  )
  return sent
}

describe('GroupModel', () => {
  test('offers only models served on chat completions, not a /v1/messages-only one', async () => {
    served({
      models: ['MiniMax-M3.1-Flash', 'igni-mock-base', 'igni-mock-base-lora-sql'],
      chat_completions: ['igni-mock-base', 'igni-mock-base-lora-sql'],
    })
    renderWithProviders(<GroupModel groupId="g-1" current={null} isAdmin />)

    expect(await screen.findByRole('option', { name: 'igni-mock-base-lora-sql' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'MiniMax-M3.1-Flash' })).not.toBeInTheDocument()
  })

  test('shows the deployment default when nothing is pinned, and the pin when there is one', async () => {
    served({ models: ['legal-reviewer'] })
    const { unmount } = renderWithProviders(<GroupModel groupId="g-1" current={null} isAdmin />)
    expect(await screen.findByRole('combobox', { name: 'Default model' })).toHaveDisplayValue('Deployment default')
    unmount()

    renderWithProviders(<GroupModel groupId="g-1" current="legal-reviewer" isAdmin />)
    await screen.findByRole('option', { name: 'legal-reviewer' })
    expect(screen.getByRole('combobox', { name: 'Default model' })).toHaveDisplayValue('legal-reviewer')
  })

  test('a pin the deployment no longer serves still shows as what is set', async () => {
    served({ models: [] })
    renderWithProviders(<GroupModel groupId="g-1" current="retired-adapter" isAdmin />)

    expect(await screen.findByRole('combobox', { name: 'Default model' })).toHaveDisplayValue('retired-adapter')
  })

  test('picking one saves it at once and says Saved', async () => {
    served({ models: ['legal-reviewer'] })
    const sent = recordPatches()
    renderWithProviders(<GroupModel groupId="g-1" current={null} isAdmin />)

    await screen.findByRole('option', { name: 'legal-reviewer' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Default model' }), 'legal-reviewer')

    await waitFor(() => expect(sent).toEqual([{ default_model: 'legal-reviewer' }]))
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('clearing it sends an empty string, not null', async () => {
    served({ models: ['legal-reviewer'] })
    const sent = recordPatches()
    renderWithProviders(<GroupModel groupId="g-1" current="legal-reviewer" isAdmin />)

    await screen.findByRole('option', { name: 'legal-reviewer' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Default model' }), 'Deployment default')

    await waitFor(() => expect(sent).toEqual([{ default_model: '' }]))
  })

  test("a refusal is said beside the row in the server's words", async () => {
    served({ models: ['legal-reviewer'] })
    recordPatches(() => HttpResponse.json({ detail: 'Nothing serves that model.' }, { status: 422 }))
    renderWithProviders(<GroupModel groupId="g-1" current={null} isAdmin />)

    await screen.findByRole('option', { name: 'legal-reviewer' })
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Default model' }), 'legal-reviewer')

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing serves that model.')
  })

  test('without the right to change it, it is plain text and asks the deployment for nothing', async () => {
    let asked = false
    server.use(http.get('/v1/portal/inference/models', () => { asked = true; return HttpResponse.json({ models: [] }) }))
    renderWithProviders(<GroupModel groupId="g-1" current={null} isAdmin={false} />)

    expect(await screen.findByText('Deployment default')).toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(asked).toBe(false)
  })
})
