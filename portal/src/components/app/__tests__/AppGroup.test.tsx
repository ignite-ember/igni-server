/**
 * The app's group: a setting row that saves on change. "No group" is the
 * app's own setup; a group that runs igni only on people's computers is
 * offered disabled, with the reason, since an app runs in the cloud.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { chooseOption, offered } from '../../../test/chooseOption'
import type { OrgApp } from '../../../types'
import { AppGroup } from '../AppGroup'

const BOT: OrgApp = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'Review bot',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  group_id: null,
  group_name: null,
  created_at: '2026-10-26T10:00:00Z',
}

function group(id: string, name: string, mode: 'local' | 'cloud' | 'local_and_cloud') {
  return {
    id,
    org_id: 'demo-org-001',
    name,
    description: null,
    default_model: null,
    theme: null,
    is_default: false,
    mode,
    created_by_user_id: 'u',
    created_at: '2026-10-26T10:00:00Z',
    updated_at: '2026-10-26T10:00:00Z',
    member_count: 0,
    entry_count: 0,
  }
}

function groups() {
  server.use(
    http.get('/v1/portal/groups', () =>
      HttpResponse.json({ groups: [group('g-legal', 'Legal', 'local_and_cloud'), group('g-desk', 'Desk', 'local')], total: 2 }),
    ),
  )
}

function recordPatches(answer: () => Response = () => HttpResponse.json(BOT)) {
  const sent: unknown[] = []
  server.use(
    http.patch('/v1/portal/apps/app-1', async ({ request }) => {
      sent.push(await request.json())
      return answer()
    }),
  )
  return sent
}

describe('AppGroup', () => {
  test('puts the app in a group, saying so', async () => {
    groups()
    const sent = recordPatches()
    renderWithProviders(<AppGroup app={BOT} onFeedback={() => {}} />)

    await offered('Legal')
    await chooseOption(screen.getByRole('combobox', { name: 'Group' }), 'g-legal')

    await expect.poll(() => sent).toEqual([{ group_id: 'g-legal' }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('takes it out with "No group"', async () => {
    groups()
    const sent = recordPatches()
    renderWithProviders(<AppGroup app={{ ...BOT, group_id: 'g-legal', group_name: 'Legal' }} onFeedback={() => {}} />)

    await offered('Legal')
    await chooseOption(screen.getByRole('combobox', { name: 'Group' }), 'No group (its own setup)')

    await expect.poll(() => sent).toEqual([{ group_id: null }])
  })

  test('offers a local-only group disabled, with the reason', async () => {
    groups()
    renderWithProviders(<AppGroup app={BOT} onFeedback={() => {}} />)

    await offered('Legal')
    await userEvent.click(screen.getByRole('combobox', { name: 'Group' }))
    const desk = within(await screen.findByRole('listbox')).getByRole('option', { name: "Desk (runs only on people's computers)" })

    expect(desk).toBeDisabled()
  })

  test('a refusal is handed to the page, with no "Saved"', async () => {
    groups()
    recordPatches(() => HttpResponse.json({ detail: 'The group must be one of the organisation\'s' }, { status: 400 }))
    const onFeedback = vi.fn()
    renderWithProviders(<AppGroup app={BOT} onFeedback={onFeedback} />)

    await offered('Legal')
    await chooseOption(screen.getByRole('combobox', { name: 'Group' }), 'g-legal')

    await expect.poll(() => onFeedback.mock.calls).toEqual([['critical', "The group must be one of the organisation's"]])
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })
})
