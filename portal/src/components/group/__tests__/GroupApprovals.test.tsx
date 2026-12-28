/**
 * A group's approval settings: shown as stored, edited together and saved
 * with one PUT, with a warning while nobody is named to decide.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import type { GroupApprovalSettings } from '../../../types'
import { settingsToSave } from '../approvalSettings'
import { GroupApprovals } from '../GroupApprovals'

const URL = '/v1/portal/groups/g-1/approvals'
const NONE: GroupApprovalSettings = { tiers: [], require_signed_from_tier: null, docchain_project: null, approvers: [] }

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
      tiers: [{ match: 'git_destructive', tier: 3 }],
      require_signed_from_tier: 2,
      docchain_project: 'p-1',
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
          tiers: [{ match: 'Bash(rm *)', tier: 1 }],
          require_signed_from_tier: null,
          docchain_project: 'p-1',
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
          { match: '  ', tier: 2 },
          { match: ' shell_execute ', tier: 1 },
        ],
        require_signed_from_tier: 3,
        docchain_project: '   ',
        approvers: ['u-1'],
      }),
    ).toEqual({
      tiers: [{ match: 'shell_execute', tier: 1 }],
      require_signed_from_tier: 3,
      docchain_project: null,
      approvers: ['u-1'],
    })
  })
})
