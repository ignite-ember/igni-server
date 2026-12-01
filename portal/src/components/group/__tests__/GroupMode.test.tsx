/**
 * Where igni runs for a group: three explained choices that save as they
 * are picked, and a warning, naming who is affected, before the one that
 * disconnects people from the cloud.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { screen, waitFor, within } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { GroupMode } from '../GroupMode'
import { GeneralTab } from '../GeneralTab'
import type { GroupMode as Mode, OrgGroupDetail } from '../../../types'

/** Every PATCH body the control sends, in order. */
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

function renderMode(current: Mode | undefined, { isAdmin = true } = {}) {
  renderWithProviders(<GroupMode groupId="g-1" groupName="Platform" memberCount={4} current={current} isAdmin={isAdmin} />)
}

async function pick(choice: string) {
  await userEvent.click(await screen.findByRole('radio', { name: choice }))
}

describe('GroupMode', () => {
  test('offers the three places igni can run, each saying what it means, the current one checked', async () => {
    renderMode('local_and_cloud')

    const both = await screen.findByRole('radio', { name: 'This computer and the cloud' })
    const local = screen.getByRole('radio', { name: 'This computer only' })
    const cloud = screen.getByRole('radio', { name: 'Cloud only' })
    expect(both).toBeChecked()
    expect(local).not.toBeChecked()
    expect(cloud).not.toBeChecked()
    expect(local.closest('label')).toHaveTextContent(/cloud igni is switched off/i)
    expect(cloud.closest('label')).toHaveTextContent(/nothing runs on their computers/i)
    expect(both.closest('label')).toHaveTextContent(/choose in the desktop app/i)
  })

  test('a group from a server older than the field reads as both, which is what it is', async () => {
    renderMode(undefined)

    expect(await screen.findByRole('radio', { name: 'This computer and the cloud' })).toBeChecked()
  })

  test('a member sees the choice and what it means, with nothing to change', async () => {
    const sent = recordPatches()
    renderMode('cloud', { isAdmin: false })

    expect(await screen.findByText('Cloud only')).toBeInTheDocument()
    expect(screen.getByText(/nothing runs on their computers/i)).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(sent).toEqual([])
  })

  test('a change that disconnects nobody is saved at once, with an inline Saved', async () => {
    const sent = recordPatches()
    renderMode('local')

    await pick('This computer and the cloud')

    await waitFor(() => expect(sent).toEqual([{ mode: 'local_and_cloud' }]))
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(await screen.findByText('Saved: people choose between their computer and the cloud')).toBeInTheDocument()
  })

  test('moving to the cloud only says people on their computer move when their run ends', async () => {
    const sent = recordPatches()
    renderMode('local_and_cloud')

    await pick('Cloud only')

    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
    expect(await screen.findByText(/move to the cloud when their current run ends/)).toBeInTheDocument()
  })

  test('moving to the cloud from computers only says so plainly', async () => {
    const sent = recordPatches()
    renderMode('local')

    await pick('Cloud only')

    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
    expect(await screen.findByText('Saved: igni runs in the cloud only')).toBeInTheDocument()
  })

  test('moving to computers only warns first, naming who is affected, and Cancel saves nothing', async () => {
    const sent = recordPatches()
    renderMode('cloud')

    await pick('This computer only')

    const dialog = await screen.findByRole('alertdialog', { name: /computers only/i })
    expect(dialog).toHaveTextContent(/disconnected at once/i)
    expect(dialog).toHaveTextContent('Anyone of the 4 people in Platform')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(sent).toEqual([])
    expect(screen.getByRole('radio', { name: 'Cloud only' })).toBeChecked()
  })

  test('confirming the warning saves the change', async () => {
    const sent = recordPatches()
    renderMode('local_and_cloud')

    await pick('This computer only')
    await screen.findByRole('alertdialog')
    await userEvent.click(screen.getByRole('button', { name: 'Switch off the cloud' }))

    await waitFor(() => expect(sent).toEqual([{ mode: 'local' }]))
    expect(await screen.findByText("Saved: igni runs on people's computers only")).toBeInTheDocument()
  })

  test("a refusal says the server's sentence", async () => {
    recordPatches(() => HttpResponse.json({ detail: 'Only an admin can change that.' }, { status: 403 }))
    renderMode('local_and_cloud')

    await pick('Cloud only')

    expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin can change that.')
  })

  test('a refusal with no sentence says what failed', async () => {
    recordPatches(() => new HttpResponse(null, { status: 500 }))
    renderMode('local_and_cloud')

    await pick('Cloud only')

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to change where igni runs')
  })
})

describe('the section on the General tab', () => {
  const GROUP: OrgGroupDetail = {
    id: 'g-1',
    org_id: 'demo-org-001',
    name: 'Default',
    description: null,
    default_model: null,
    theme: null,
    is_default: true,
    mode: 'local_and_cloud',
    created_by_user_id: 'demo-user-001',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    member_count: 3,
    entry_count: 0,
  }

  function renderTab(isAdmin: boolean) {
    server.use(
      http.get('/v1/portal/groups/g-1/entries', () => HttpResponse.json({ entries: [], total: 0 })),
      http.get('/v1/portal/inference/models', () => HttpResponse.json({ models: [] })),
    )
    renderWithProviders(
      <Routes>
        <Route path="/groups/:id" element={<GeneralTab group={GROUP} isAdmin={isAdmin} tabHref={(t) => `?tab=${t}`} onAddTools={() => {}} />} />
      </Routes>,
      { route: '/groups/g-1' },
    )
  }

  test('an admin may change it on the Default group, whose model stays read-only', async () => {
    const sent = recordPatches()
    renderTab(true)

    const section = await screen.findByRole('region', { name: 'Where igni runs' })
    expect(screen.queryByRole('combobox', { name: 'Default model' })).not.toBeInTheDocument()
    await userEvent.click(within(section).getByRole('radio', { name: 'Cloud only' }))
    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
  })

  test('a member sees where igni runs and cannot change it', async () => {
    renderTab(false)

    const section = await screen.findByRole('region', { name: 'Where igni runs' })
    expect(within(section).getByText('This computer and the cloud')).toBeInTheDocument()
    expect(within(section).queryByRole('radio')).not.toBeInTheDocument()
  })
})
