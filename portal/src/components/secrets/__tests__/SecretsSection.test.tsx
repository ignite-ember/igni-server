/**
 * A scope's named secrets: names with when and by whom each was set,
 * adding one (a name and a write-only value), replacing a value and
 * removing one behind a confirm. A value is never shown back.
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
  return renderWithProviders(<SecretsSection path={PATH} whose="this group's" />)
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

    renderWithProviders(<SecretsSection path="/portal/me/secrets" title="My secrets" who="Only your own cloud igni's agents get these." />)

    expect(await screen.findByText('GITHUB_TOKEN')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'My secrets' })).toBeInTheDocument()
    expect(screen.getByText(/^Only your own cloud igni's agents get these\. A value is never shown again/)).toBeInTheDocument()
    expect(screen.queryByText(/workspaces get these/)).not.toBeInTheDocument()
  })

  test('says so when there are none', async () => {
    section()

    expect(await screen.findByText('No secrets yet.')).toBeInTheDocument()
  })

  test('adds one with a name and a value typed into a password field', async () => {
    let sent: { path: string; body: unknown } | null = null
    let listed = [TOKEN]
    server.use(
      http.get(`/v1${PATH}`, () => HttpResponse.json({ secrets: listed })),
      http.put(`/v1${PATH}/:name`, async ({ request, params }) => {
        sent = { path: String(params.name), body: await request.json() }
        listed = [TOKEN, { name: 'NPM_TOKEN', updated_at: RECENT, updated_by: 'alex@ember.sh' }]
        return HttpResponse.json(listed[1], { status: 201 })
      }),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Add secret' }))
    const dialog = screen.getByRole('dialog', { name: 'Add secret' })
    const value = within(dialog).getByLabelText('Value')
    expect(value).toHaveAttribute('type', 'password')
    expect(value).toHaveValue('')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'NPM_TOKEN')
    await userEvent.type(value, 's3cr3t')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))

    await expect.poll(() => sent).toEqual({ path: 'NPM_TOKEN', body: { value: 's3cr3t' } })
    expect(await screen.findByText('NPM_TOKEN')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('s3cr3t')).not.toBeInTheDocument()
  })

  test('refuses a name an environment variable cannot have, or one already there, before asking the server', async () => {
    let calls = 0
    listing([TOKEN])
    server.use(
      http.put(`/v1${PATH}/:name`, () => {
        calls += 1
        return HttpResponse.json(TOKEN)
      }),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Add secret' }))
    const dialog = screen.getByRole('dialog', { name: 'Add secret' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'github-token')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'v')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))
    expect(await within(dialog).findByText(/Use capital letters, digits and underscores/)).toBeInTheDocument()

    await userEvent.clear(within(dialog).getByLabelText('Name'))
    await userEvent.type(within(dialog).getByLabelText('Name'), 'GITHUB_TOKEN')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))
    expect(await within(dialog).findByText('There is already a secret named GITHUB_TOKEN. Replace its value instead.')).toBeInTheDocument()

    await userEvent.clear(within(dialog).getByLabelText('Value'))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))
    expect(await within(dialog).findByText('Enter the value.')).toBeInTheDocument()
    expect(calls).toBe(0)
  })

  test("shows the server's refusal in the dialog", async () => {
    listing([])
    server.use(
      http.put(`/v1${PATH}/:name`, () =>
        HttpResponse.json({ detail: 'LD_PRELOAD is reserved for the VM itself and cannot be a secret' }, { status: 422 }),
      ),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Add secret' }))
    const dialog = screen.getByRole('dialog', { name: 'Add secret' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'LD_PRELOAD')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'v')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add secret' }))

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('LD_PRELOAD is reserved for the VM itself and cannot be a secret')
  })

  test('replaces a value without asking for the name or showing the old value', async () => {
    let sent: { path: string; body: unknown } | null = null
    listing([TOKEN])
    server.use(
      http.put(`/v1${PATH}/:name`, async ({ request, params }) => {
        sent = { path: String(params.name), body: await request.json() }
        return HttpResponse.json(TOKEN)
      }),
    )
    section()

    await userEvent.click(await screen.findByRole('button', { name: 'Replace the value of GITHUB_TOKEN' }))
    const dialog = screen.getByRole('dialog', { name: 'Replace the value of GITHUB_TOKEN' })
    expect(within(dialog).queryByLabelText('Name')).not.toBeInTheDocument()
    expect(within(dialog).getByLabelText('Value')).toHaveValue('')
    await userEvent.type(within(dialog).getByLabelText('Value'), 'rotated')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Replace value' }))

    await expect.poll(() => sent).toEqual({ path: 'GITHUB_TOKEN', body: { value: 'rotated' } })
    expect(await screen.findByText('Value replaced')).toBeInTheDocument()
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
})
