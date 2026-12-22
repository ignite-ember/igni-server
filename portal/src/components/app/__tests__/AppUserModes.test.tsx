/**
 * Which modes the people using an app may switch their chat to: one switch
 * per mode, saved as it flips. Ask is always on; Strict and Plan are on and
 * Accept edits and Auto off until an admin changes them. An app from an
 * older server, with no set, reads as Strict and Plan.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { OrgApp } from '../../../types'
import { AppUserModes } from '../AppUserModes'

const ISORA: OrgApp = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'Isora',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  group_id: 'g-isora',
  group_name: 'Isora',
  approvals: 'ask',
  user_modes: ['dontAsk', 'plan'],
  created_at: '2026-10-26T10:00:00Z',
}

function recordPatches(answer: () => Response = () => HttpResponse.json(ISORA)) {
  const sent: unknown[] = []
  server.use(
    http.patch('/v1/portal/apps/app-1', async ({ request }) => {
      sent.push(await request.json())
      return answer()
    }),
  )
  return sent
}

const switchFor = (label: string) => screen.getByRole('switch', { name: `Allow ${label}` })

describe('AppUserModes', () => {
  test('shows one switch per mode, Ask on and fixed, Auto off', () => {
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)
    expect(switchFor('Ask')).toBeChecked()
    expect(switchFor('Ask')).toBeDisabled()
    expect(switchFor('Strict')).toBeChecked()
    expect(switchFor('Plan')).toBeChecked()
    expect(switchFor('Accept edits')).not.toBeChecked()
    expect(switchFor('Auto')).not.toBeChecked()
    expect(screen.getByText(/Always available/)).toBeInTheDocument()
  })

  test('turning Auto on sends the whole set, in order, and says saved on that row', async () => {
    const sent = recordPatches()
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)

    await userEvent.click(switchFor('Auto'))

    await expect.poll(() => sent).toEqual([{ user_modes: ['dontAsk', 'plan', 'bypassPermissions'] }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('turning Plan off keeps the others', async () => {
    const sent = recordPatches()
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)

    await userEvent.click(switchFor('Plan'))

    await expect.poll(() => sent).toEqual([{ user_modes: ['dontAsk'] }])
  })

  test("Auto's description says what still holds", () => {
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)
    expect(
      screen.getByText('No approvals at all; the safety check, deny rules, secrets and network policy still hold.'),
    ).toBeInTheDocument()
  })

  test('an app in no group is told the modes take effect in one', () => {
    renderWithProviders(<AppUserModes app={{ ...ISORA, group_id: null, group_name: null }} onFeedback={() => {}} />)
    expect(screen.getByText(/Takes effect while the app is in a group/)).toBeInTheDocument()
  })

  test('an app from an older server reads as Strict and Plan', () => {
    const older: OrgApp = { ...ISORA }
    delete older.user_modes
    renderWithProviders(<AppUserModes app={older} onFeedback={() => {}} />)
    expect(switchFor('Strict')).toBeChecked()
    expect(switchFor('Plan')).toBeChecked()
    expect(switchFor('Auto')).not.toBeChecked()
  })

  test('a refused save is reported and nothing says saved', async () => {
    recordPatches(() => HttpResponse.json({ detail: 'No such app' }, { status: 404 }))
    const told: string[] = []
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={(_, text) => told.push(String(text))} />)

    await userEvent.click(switchFor('Accept edits'))

    await expect.poll(() => told.length).toBe(1)
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
  })
})
