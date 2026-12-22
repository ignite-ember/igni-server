/**
 * Which modes the people using an app may switch their chat to, saved
 * inline as it changes. Auto is off until an admin turns it on; an app from
 * an older server, with no limit, reads as Ask and Strict.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { chooseOption } from '../../../test/chooseOption'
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
  user_mode_limit: 'default',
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

describe('AppUserModes', () => {
  test('turns Auto on for the app users, saving only this field', async () => {
    const sent = recordPatches()
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)

    await chooseOption(screen.getByRole('combobox', { name: 'Modes its users may pick' }), 'bypassPermissions')

    await expect.poll(() => sent).toEqual([{ user_mode_limit: 'bypassPermissions' }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('says Auto stays off by default, and Plan is always open', () => {
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={() => {}} />)
    expect(screen.getByText(/Auto stays off\. Plan is always open\./)).toBeInTheDocument()
  })

  test('says what still holds when Auto is allowed', () => {
    renderWithProviders(<AppUserModes app={{ ...ISORA, user_mode_limit: 'bypassPermissions' }} onFeedback={() => {}} />)
    expect(screen.getByText(/no approvals at all\. The safety check/)).toBeInTheDocument()
  })

  test('an app in no group is told the limit takes effect in one', () => {
    renderWithProviders(<AppUserModes app={{ ...ISORA, group_id: null, group_name: null }} onFeedback={() => {}} />)
    expect(screen.getByText(/Takes effect while the app is in a group/)).toBeInTheDocument()
  })

  test('an app from an older server reads as Ask and Strict', () => {
    const older: OrgApp = { ...ISORA }
    delete older.user_mode_limit
    renderWithProviders(<AppUserModes app={older} onFeedback={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'Modes its users may pick' })).toHaveTextContent('Ask and Strict')
  })

  test('a refused save is reported', async () => {
    recordPatches(() => HttpResponse.json({ detail: 'No such app' }, { status: 404 }))
    const told: string[] = []
    renderWithProviders(<AppUserModes app={ISORA} onFeedback={(_, text) => told.push(String(text))} />)

    await chooseOption(screen.getByRole('combobox', { name: 'Modes its users may pick' }), 'acceptEdits')

    await expect.poll(() => told.length).toBe(1)
  })
})
