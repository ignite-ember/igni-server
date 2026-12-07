/**
 * The app's approvals policy: how the tool calls in its workspaces are
 * approved, saved inline as it changes. Under "approve every call" the
 * safety check's wait shows too; null in it is "wait for a client".
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { chooseOption } from '../../../test/chooseOption'
import type { OrgApp } from '../../../types'
import { AppApprovals } from '../AppApprovals'

const QA: OrgApp = {
  app_id: 'app-1',
  client_id: 'app-1',
  name: 'abb-qa',
  owner_user_id: 'demo-user-001',
  owner_email: 'alex@ember.sh',
  thumbprint: 'thumb-1',
  vm_profile_id: null,
  group_id: 'g-qa',
  group_name: 'QA',
  approvals: 'ask',
  approvals_guard_wait_seconds: 300,
  created_at: '2026-10-26T10:00:00Z',
}

function recordPatches(answer: () => Response = () => HttpResponse.json(QA)) {
  const sent: unknown[] = []
  server.use(
    http.patch('/v1/portal/apps/app-1', async ({ request }) => {
      sent.push(await request.json())
      return answer()
    }),
  )
  return sent
}

describe('AppApprovals', () => {
  test('sets the app to approve every call in its workspace, saying so', async () => {
    const sent = recordPatches()
    renderWithProviders(<AppApprovals app={QA} onFeedback={() => {}} />)

    await chooseOption(screen.getByRole('combobox', { name: 'Tool calls' }), 'sandbox')

    await expect.poll(() => sent).toEqual([{ approvals: 'sandbox' }])
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('says what each policy does', () => {
    renderWithProviders(<AppApprovals app={{ ...QA, approvals: 'rules' }} onFeedback={() => {}} />)
    expect(screen.getByText(/The group's rules decide/)).toBeInTheDocument()
  })

  test("asks for the safety check's wait only when every call is approved", () => {
    const { unmount } = renderWithProviders(<AppApprovals app={QA} onFeedback={() => {}} />)
    expect(screen.queryByRole('combobox', { name: 'When the safety check stops a call' })).not.toBeInTheDocument()
    unmount()

    renderWithProviders(<AppApprovals app={{ ...QA, approvals: 'sandbox' }} onFeedback={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'When the safety check stops a call' })).toHaveTextContent('Wait 5 minutes for a client')
    expect(screen.getByText(/safety check still stops a dangerous call/)).toBeInTheDocument()
  })

  test('"wait for a client" is null, and a wait is seconds', async () => {
    const sent = recordPatches()
    renderWithProviders(<AppApprovals app={{ ...QA, approvals: 'sandbox' }} onFeedback={() => {}} />)
    const wait = screen.getByRole('combobox', { name: 'When the safety check stops a call' })

    await chooseOption(wait, 'forever')
    await expect.poll(() => sent).toEqual([{ approvals_guard_wait_seconds: null }])
    await chooseOption(wait, '0')
    await expect.poll(() => sent).toEqual([{ approvals_guard_wait_seconds: null }, { approvals_guard_wait_seconds: 0 }])
  })

  test('shows a stored null as "wait for a client"', () => {
    renderWithProviders(<AppApprovals app={{ ...QA, approvals: 'sandbox', approvals_guard_wait_seconds: null }} onFeedback={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'When the safety check stops a call' })).toHaveTextContent(/^Wait for a client$/)
  })

  test('an app in no group is told the policy takes effect in one', () => {
    renderWithProviders(<AppApprovals app={{ ...QA, group_id: null, group_name: null }} onFeedback={() => {}} />)
    expect(screen.getByText(/Takes effect while the app is in a group/)).toBeInTheDocument()
  })

  test('an app from an older server reads as asking', () => {
    const older: OrgApp = { ...QA }
    delete older.approvals
    delete older.approvals_guard_wait_seconds
    renderWithProviders(<AppApprovals app={older} onFeedback={() => {}} />)
    expect(screen.getByRole('combobox', { name: 'Tool calls' })).toHaveTextContent('Ask a connected client')
  })

  test("a refusal is the tab's to show", async () => {
    recordPatches(() => HttpResponse.json({ detail: 'No such app' }, { status: 404 }))
    const onFeedback = vi.fn()
    renderWithProviders(<AppApprovals app={QA} onFeedback={onFeedback} />)

    await chooseOption(screen.getByRole('combobox', { name: 'Tool calls' }), 'rules')

    await expect.poll(() => onFeedback.mock.calls.length).toBe(1)
    expect(onFeedback.mock.calls[0][0]).toBe('critical')
  })
})
