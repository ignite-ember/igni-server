/**
 * Where igni runs for a group: three explained choices, each confirmed
 * first with what it does to the group's people right away, counted where
 * the server says how many of them use the cloud.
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

function renderMode(current: Mode | undefined, { isAdmin = true, cloudCount = undefined as number | undefined } = {}) {
  renderWithProviders(
    <GroupMode groupId="g-1" groupName="Platform" memberCount={4} cloudCount={cloudCount} current={current} isAdmin={isAdmin} />,
  )
}

async function pick(choice: string) {
  await userEvent.click(await screen.findByRole('radio', { name: choice }))
}

/** Pick a mode and confirm the dialog it opens; returns the dialog's text. */
async function pickAndConfirm(choice: string, confirmLabel: string): Promise<string> {
  await pick(choice)
  const dialog = await screen.findByRole('alertdialog')
  const text = dialog.textContent ?? ''
  await userEvent.click(within(dialog).getByRole('button', { name: confirmLabel }))
  return text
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

  test('letting people choose asks first, says they can switch themselves, then saves', async () => {
    const sent = recordPatches()
    renderMode('local')

    await pick('This computer and the cloud')
    const dialog = await screen.findByRole('alertdialog', { name: 'Let people choose where igni runs?' })
    expect(dialog).toHaveTextContent('The 4 people in Platform can switch themselves between their computer and the cloud in the desktop app, right away.')
    expect(sent).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Let them choose' }))

    await waitFor(() => expect(sent).toEqual([{ mode: 'local_and_cloud' }]))
    expect(await screen.findByText('Saved: people choose between their computer and the cloud')).toBeInTheDocument()
  })

  test('moving to the cloud only asks first, counting who moves when their run ends', async () => {
    const sent = recordPatches()
    renderMode('local_and_cloud', { cloudCount: 1 })

    await pick('Cloud only')
    const dialog = await screen.findByRole('alertdialog', { name: 'Run igni in the cloud only?' })
    expect(dialog).toHaveTextContent(
      'The 3 people in Platform using igni on their computer move to the cloud when their current run ends; a run gets up to 10 minutes to finish.',
    )
    expect(sent).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move to the cloud' }))

    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(await screen.findByText(/^Saved: people using igni on their computer move to the cloud/)).toBeInTheDocument()
  })

  test('moving to the cloud when everybody is there already says so', async () => {
    recordPatches()
    renderMode('local_and_cloud', { cloudCount: 4 })

    await pick('Cloud only')

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('Everyone in Platform already uses igni in the cloud.')
  })

  test('moving to the cloud from computers only says so plainly once saved', async () => {
    const sent = recordPatches()
    renderMode('local')

    expect(await pickAndConfirm('Cloud only', 'Move to the cloud')).toMatch(/Anyone in Platform using igni on their computer moves/)

    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
    expect(await screen.findByText('Saved: igni runs in the cloud only')).toBeInTheDocument()
  })

  test('every change can be cancelled, and Cancel saves nothing', async () => {
    const sent = recordPatches()
    renderMode('local_and_cloud')

    for (const choice of ['Cloud only', 'This computer only']) {
      await pick(choice)
      await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    }

    expect(sent).toEqual([])
    expect(screen.getByRole('radio', { name: 'This computer and the cloud' })).toBeChecked()
  })

  test('moving to computers only counts who is moved back from the cloud now', async () => {
    recordPatches()
    renderMode('local_and_cloud', { cloudCount: 1 })

    await pick('This computer only')

    expect(await screen.findByRole('alertdialog', { name: /computers only/i })).toHaveTextContent(
      'The 1 person in Platform using igni in the cloud is moved back to igni on their computer now.',
    )
  })

  test('moving to computers only warns first, naming who is affected, and Cancel saves nothing', async () => {
    const sent = recordPatches()
    renderMode('cloud')

    await pick('This computer only')

    const dialog = await screen.findByRole('alertdialog', { name: /computers only/i })
    expect(dialog).toHaveTextContent('Anyone in Platform who is using igni in the cloud is moved back to igni on their computer now.')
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

    await pickAndConfirm('Cloud only', 'Move to the cloud')

    expect(await screen.findByRole('alert')).toHaveTextContent('Only an admin can change that.')
  })

  test('a refusal with no sentence says what failed', async () => {
    recordPatches(() => new HttpResponse(null, { status: 500 }))
    renderMode('local_and_cloud')

    await pickAndConfirm('Cloud only', 'Move to the cloud')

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
    cloud_member_count: 2,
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
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('The 1 person in Default using igni on their computer moves to the cloud')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Move to the cloud' }))
    await waitFor(() => expect(sent).toEqual([{ mode: 'cloud' }]))
  })

  test('a member sees where igni runs and cannot change it', async () => {
    renderTab(false)

    const section = await screen.findByRole('region', { name: 'Where igni runs' })
    expect(within(section).getByText('This computer and the cloud')).toBeInTheDocument()
    expect(within(section).queryByRole('radio')).not.toBeInTheDocument()
  })
})
