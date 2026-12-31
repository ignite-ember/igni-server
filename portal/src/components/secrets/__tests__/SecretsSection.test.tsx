/**
 * A scope's named secrets: names with when and by whom each was set, the
 * ways to the pages that add one and replace a value (SecretPage.test.tsx),
 * and removing one behind a confirm. A value is never shown back.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { SecretsSection } from '../SecretsSection'

const PATH = '/portal/groups/g-1/secrets'
const RECENT = new Date(Date.now() - 5 * 60_000).toISOString()
const TOKEN = { name: 'GITHUB_TOKEN', updated_at: RECENT, updated_by: 'ada@acme.com' }
const BY_APP = { name: 'OPENAI_KEY', updated_at: RECENT, updated_by: null }

function section() {
  return renderWithProviders(<SecretsSection path={PATH} pagesAt="/groups/g-1/secrets" whose="this group's" />)
}

function listing(secrets: unknown[]) {
  server.use(http.get(`/v1${PATH}`, () => HttpResponse.json({ secrets })))
}

describe('SecretsSection', () => {
  test('lists names with when and by whom, and says what agents get', async () => {
    listing([TOKEN, BY_APP])

    section()

    expect(await screen.findByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(screen.getByText('Updated 5 min ago by ada@acme.com')).toBeInTheDocument()
    expect(screen.getByText('Updated 5 min ago')).toBeInTheDocument()
    expect(screen.getByText(/Agents in this group's workspaces get these as environment variables in their shell commands/)).toBeInTheDocument()
    expect(screen.getByText(/never shown again after saving/)).toBeInTheDocument()
  })

  test("a person's section takes its own title and says who gets them instead", async () => {
    server.use(http.get('/v1/portal/me/secrets', () => HttpResponse.json({ secrets: [TOKEN] })))

    renderWithProviders(<SecretsSection path="/portal/me/secrets" pagesAt="/settings/secrets" title="My secrets" who="Only your own cloud igni's agents get these." />)

    expect(await screen.findByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'My secrets' })).toBeInTheDocument()
    expect(screen.getByText(/^Only your own cloud igni's agents get these\. A value is never shown again/)).toBeInTheDocument()
    expect(screen.queryByText(/workspaces get these/)).not.toBeInTheDocument()
  })

  test('says so when there are none', async () => {
    section()

    expect(await screen.findByText('No secrets yet.')).toBeInTheDocument()
  })

  test('adding one and replacing a value open pages of their own', async () => {
    listing([TOKEN])

    section()

    expect(await screen.findByRole('link', { name: 'Replace the value of GITHUB_TOKEN' })).toHaveAttribute('href', '/groups/g-1/secrets/GITHUB_TOKEN')
    expect(screen.getByRole('link', { name: 'Add secret' })).toHaveAttribute('href', '/groups/g-1/secrets/new')
    expect(screen.queryByRole('button', { name: 'Add secret' })).not.toBeInTheDocument()
  })

  test("a query the pages keep, like a super admin's organisation, goes with them", async () => {
    server.use(http.get('/v1/portal/orgs/o2/vm-profiles/p-1/secrets', () => HttpResponse.json({ secrets: [TOKEN] })))

    renderWithProviders(
      <SecretsSection path="/portal/orgs/o2/vm-profiles/p-1/secrets" pagesAt="/cloud-workspaces/profiles/p-1/secrets" search="?org=o2" whose="this profile's" />,
    )

    expect(await screen.findByRole('link', { name: 'Replace the value of GITHUB_TOKEN' })).toHaveAttribute(
      'href',
      '/cloud-workspaces/profiles/p-1/secrets/GITHUB_TOKEN?org=o2',
    )
    expect(screen.getByRole('link', { name: 'Add secret' })).toHaveAttribute('href', '/cloud-workspaces/profiles/p-1/secrets/new?org=o2')
  })

  test('removes one only after a confirm', async () => {
    let removed: string | null = null
    let listed = [TOKEN]
    server.use(
      http.get(`/v1${PATH}`, () => HttpResponse.json({ secrets: listed })),
      http.delete(`/v1${PATH}/:name`, ({ params }) => {
        removed = String(params.name)
        listed = []
        return new HttpResponse(null, { status: 204 })
      }),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Remove GITHUB_TOKEN' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Remove GITHUB_TOKEN?' })
    expect(confirm).toHaveTextContent('Agents stop getting GITHUB_TOKEN in sessions that start from now on.')
    expect(removed).toBeNull()
    await userEvent.click(within(confirm).getByRole('button', { name: 'Remove' }))

    await expect.poll(() => removed).toBe('GITHUB_TOKEN')
    expect(await screen.findByText('No secrets yet.')).toBeInTheDocument()
  })

  test('cancelling the confirm removes nothing', async () => {
    let calls = 0
    listing([TOKEN])
    server.use(
      http.delete(`/v1${PATH}/:name`, () => {
        calls += 1
        return new HttpResponse(null, { status: 204 })
      }),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Remove GITHUB_TOKEN' }))
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    expect(screen.getByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test('says which jobs name a secret, a few by name and the rest counted', async () => {
    const used = [
      { use_kind: 'scheduled_task', use_name: 'Nightly sync', producer_kind: 'person', producer_name: 'ada@acme.com' },
      { use_kind: 'workflow', use_name: 'onboard', producer_kind: 'space', producer_name: 'cust-1' },
      { use_kind: 'workflow', use_name: 'digest', producer_kind: 'app', producer_name: 'Tutor' },
      { use_kind: 'workflow', use_name: 'extra', producer_kind: 'app', producer_name: 'Tutor' },
    ]
    listing([{ ...TOKEN, used_by: used }, BY_APP])

    section()

    expect(await screen.findByTestId('used-by-GITHUB_TOKEN')).toHaveTextContent(
      'Used by the task Nightly sync (ada@acme.com), the workflow onboard (space cust-1), the workflow digest (Tutor) and 1 more.',
    )
    expect(screen.queryByTestId('used-by-OPENAI_KEY')).not.toBeInTheDocument()
  })

  test('removing a secret a job names says so before it goes', async () => {
    const used = [{ use_kind: 'workflow', use_name: 'weekly-report', producer_kind: 'app', producer_name: 'Tutor' }]
    listing([{ ...TOKEN, used_by: used }])

    section()
    await userEvent.click(await screen.findByRole('button', { name: 'Remove GITHUB_TOKEN' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Remove GITHUB_TOKEN?' })
    expect(within(dialog).getByText(/It is named by the workflow weekly-report \(Tutor\)\. Their runs will not start until it is back\./)).toBeInTheDocument()
  })

  test('a sealed one says where it may be used, and removing it speaks of services', async () => {
    listing([{ ...TOKEN, name: 'CRM_KEY', sealed: true, services: ['svc-crm'], addresses: [{ host: 'crm.acme.com', port: 443 }] }, { ...BY_APP, sealed: true }])

    section()

    expect(await screen.findByText(/One service can use it, with crm\.acme\.com:443\./)).toBeInTheDocument()
    expect(screen.getByText(/No service can use it\./)).toBeInTheDocument()
    expect(screen.getAllByText('Sealed')).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Remove CRM_KEY' }))
    expect(within(screen.getByRole('alertdialog')).getByText(/No service can use CRM_KEY any more\. Its value cannot be recovered\./)).toBeInTheDocument()
  })

  test('an admin locks and unlocks one, and lets the level take sealed secrets only', async () => {
    const sent: unknown[] = []
    let locked = false
    let only: string[] = ['profile']
    server.use(
      http.get(`/v1${PATH}`, () => HttpResponse.json({ secrets: [{ ...TOKEN, locked }], sealed_only: only })),
      http.put(`/v1${PATH}/GITHUB_TOKEN/lock`, async ({ request }) => {
        const body = (await request.json()) as { locked: boolean }
        sent.push(body)
        locked = body.locked
        return new HttpResponse(null, { status: 204 })
      }),
      http.put('/v1/portal/groups/g-1/sealed-only', async ({ request }) => {
        sent.push(await request.json())
        only = ['profile', 'group']
        return new HttpResponse(null, { status: 204 })
      }),
    )
    renderWithProviders(
      <SecretsSection path={PATH} pagesAt="/groups/g-1/secrets" whose="this group's" lockable sealedOnlyPath="/portal/groups/g-1/sealed-only" sealedOnlyLevel="group" />,
    )

    await userEvent.click(await screen.findByRole('button', { name: 'Lock GITHUB_TOKEN' }))
    expect(await screen.findByRole('button', { name: 'Unlock GITHUB_TOKEN' })).toBeInTheDocument()
    expect(screen.getByText('Locked')).toBeInTheDocument()
    // The profile's own rule is not this group's switch.
    const toggle = screen.getByRole('switch', { name: 'Only sealed secrets' })
    expect(toggle).toHaveAttribute('aria-checked', 'false')
    await userEvent.click(toggle)
    await expect.poll(() => screen.getByRole('switch', { name: 'Only sealed secrets' }).getAttribute('aria-checked')).toBe('true')
    expect(sent).toEqual([{ locked: true }, { sealed_only: true }])
  })
})
