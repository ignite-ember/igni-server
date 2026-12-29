/**
 * A group's approval settings: shown as stored, edited together and saved
 * with one PUT, with a warning while nobody is named to decide. Each rule
 * says how long its requests wait, and a run nobody is at may wait for a
 * phone once requests go to a DocChain project.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { GroupApprovalSettings } from '../../../types'
import { settingsToSave, waitLabel } from '../approvalSettings'
import { GroupApprovals } from '../GroupApprovals'

const URL = '/v1/portal/groups/g-1/approvals'
const NONE: GroupApprovalSettings = {
  tiers: [],
  require_signed_from_tier: null,
  docchain_project: null,
  remote: false,
  approvers: [],
}

function stored(settings: GroupApprovalSettings, answer?: () => Response) {
  const sent: unknown[] = []
  server.use(
    http.get(URL, () => HttpResponse.json(settings)),
    http.put(URL, async ({ request }) => {
      const body = await request.json()
      sent.push(body)
      return answer ? answer() : HttpResponse.json(body)
    }),
  )
  return sent
}

describe('GroupApprovals', () => {
  test('shows what is stored, approvers by name', async () => {
    stored({
      tiers: [{ match: 'git_destructive', tier: 3, ttl_seconds: null }],
      require_signed_from_tier: 2,
      docchain_project: 'p-1',
      remote: false,
      approvers: ['demo-user-001'],
    })
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    expect(await screen.findByDisplayValue('p-1')).toBeInTheDocument()
    expect(await screen.findByText('Alex Chen')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Rule 1' })).toHaveValue('git_destructive')
    expect(screen.queryByText(/Nobody is named to decide/)).not.toBeInTheDocument()
  })

  test('an admin sets a project, an approver and a rule, and saves them in one PUT', async () => {
    const sent = stored(NONE)
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    await userEvent.type(await screen.findByPlaceholderText("The project's id"), ' p-1 ')
    expect(screen.getByText(/Nobody is named to decide/)).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('combobox', { name: 'Add an approver' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Alex Chen' }))
    expect(screen.queryByText(/Nobody is named to decide/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add a rule' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Rule 1' }), 'Bash(rm *)')
    await userEvent.click(screen.getByRole('button', { name: 'Save approvals' }))

    await waitFor(() =>
      expect(sent).toEqual([
        {
          tiers: [{ match: 'Bash(rm *)', tier: 1, ttl_seconds: null }],
          require_signed_from_tier: null,
          docchain_project: 'p-1',
          remote: false,
          approvers: ['demo-user-001'],
        },
      ]),
    )
    expect(await screen.findByText('Saved')).toBeInTheDocument()
  })

  test('a refusal is shown', async () => {
    stored(NONE, () => HttpResponse.json({ detail: 'Not an active member of this organisation: u-9' }, { status: 422 }))
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    await userEvent.type(await screen.findByPlaceholderText("The project's id"), 'p-1')
    await userEvent.click(screen.getByRole('button', { name: 'Save approvals' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Not an active member')
  })

  test('what is saved drops rules with no match and an empty project', () => {
    expect(
      settingsToSave({
        tiers: [
          { match: '  ', tier: 2, ttl_seconds: null },
          { match: ' shell_execute ', tier: 1, ttl_seconds: 3600 },
        ],
        require_signed_from_tier: 3,
        docchain_project: '   ',
        remote: true,
        approvers: ['u-1'],
      }),
    ).toEqual({
      tiers: [{ match: 'shell_execute', tier: 1, ttl_seconds: 3600 }],
      require_signed_from_tier: 3,
      docchain_project: null,
      remote: false,
      approvers: ['u-1'],
    })
  })

  test('a rule shows its wait, and the default says what igni does', async () => {
    stored({
      ...NONE,
      tiers: [
        { match: 'git_destructive', tier: 3, ttl_seconds: 900 },
        { match: 'shell_execute', tier: 1, ttl_seconds: null },
      ],
    })
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    const first = await screen.findByRole('combobox', { name: "How long rule 1's requests wait" })
    const second = screen.getByRole('combobox', { name: "How long rule 2's requests wait" })
    expect(first).toHaveTextContent('Waits 15 minutes')
    expect(second).toHaveTextContent('Waits no limit')

    await userEvent.type(screen.getByPlaceholderText("The project's id"), 'p-1')
    expect(second).toHaveTextContent('Waits 24 hours')
  })

  test('a wait set outside the portal is shown as it is', async () => {
    stored({ ...NONE, tiers: [{ match: 'shell_execute', tier: 1, ttl_seconds: 5400 }] })
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    expect(
      await screen.findByRole('combobox', { name: "How long rule 1's requests wait" }),
    ).toHaveTextContent('Waits 90 minutes')
  })

  test("an admin sets a rule's wait and lets unattended runs wait for a phone", async () => {
    const sent = stored({ ...NONE, docchain_project: 'p-1', tiers: [{ match: 'shell_execute', tier: 1, ttl_seconds: null }] })
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    await userEvent.click(await screen.findByRole('combobox', { name: "How long rule 1's requests wait" }))
    await userEvent.click(await screen.findByRole('option', { name: 'Waits 4 hours' }))
    await userEvent.click(screen.getByRole('combobox', { name: 'When nobody is at the computer' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Wait for a decision from a phone' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save approvals' }))

    await waitFor(() =>
      expect(sent).toEqual([
        {
          ...NONE,
          tiers: [{ match: 'shell_execute', tier: 1, ttl_seconds: 4 * 3600 }],
          docchain_project: 'p-1',
          remote: true,
        },
      ]),
    )
  })

  test('without a DocChain project an unattended run is refused, and clearing the project turns the wait off', async () => {
    const sent = stored({ ...NONE, docchain_project: 'p-1', remote: true })
    renderWithProviders(<GroupApprovals groupId="g-1" />)

    const choice = await screen.findByRole('combobox', { name: 'When nobody is at the computer' })
    expect(choice).toHaveTextContent('Wait for a decision from a phone')
    expect(choice).toBeEnabled()

    await userEvent.clear(screen.getByPlaceholderText("The project's id"))
    expect(choice).toHaveTextContent('Refuse the request')
    expect(choice).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Save approvals' }))

    await waitFor(() => expect(sent).toEqual([NONE]))
  })

  test('a wait is said in its largest whole unit', () => {
    expect([60, 900, 3600, 5400, 86400, 3 * 86400, 30 * 86400, 61].map(waitLabel)).toEqual([
      '1 minute',
      '15 minutes',
      '1 hour',
      '90 minutes',
      '24 hours',
      '3 days',
      '30 days',
      '61 seconds',
    ])
  })
})
