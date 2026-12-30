/** Cloud workspaces › People's spaces: whose each space is, and erasing one. */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'

import { renderWithProviders } from '../../../../test/render'
import { server } from '../../../../test/server'
import type { PersonSpace } from '../../../../types'
import { PeopleSpacesTab } from '../PeopleSpacesTab'

const RESEARCH: PersonSpace = {
  id: 's-1',
  name: 'Research',
  owner: { id: 'u-ada', email: 'ada@acme.com', full_name: 'Ada Lovelace' },
  profile: { id: 'p-1', name: 'Docker box' },
  active: true,
  legal_hold: false,
  created_at: '2026-12-01T10:00:00Z',
  last_used_at: '2026-12-02T10:00:00Z',
}
const BUILDS: PersonSpace = {
  ...RESEARCH,
  id: 's-2',
  name: 'Builds',
  owner: { id: 'u-max', email: 'max@acme.com', full_name: null },
  active: false,
  legal_hold: true,
  last_used_at: null,
}

/** The server's list, which a delete takes from; the ids deleted. */
function serve(spaces: PersonSpace[], refusal?: { error: string; detail: string }) {
  let kept = spaces
  const deleted: string[] = []
  server.use(
    http.get('/v1/portal/orgs/org-1/spaces', () => HttpResponse.json({ org_id: 'org-1', spaces: kept })),
    http.delete('/v1/portal/orgs/org-1/spaces/:id', ({ params }) => {
      if (refusal) return HttpResponse.json(refusal, { status: 409 })
      deleted.push(String(params.id))
      kept = kept.filter((s) => s.id !== params.id)
      return new HttpResponse(null, { status: 204 })
    }),
  )
  renderWithProviders(<PeopleSpacesTab frame={{ title: 'Cloud workspaces', tabs: null }} orgId="org-1" />)
  return deleted
}

describe("People's spaces", () => {
  test('each space with its person, profile and last use', async () => {
    serve([RESEARCH, BUILDS])

    const research = await screen.findByRole('row', { name: /Research/ })
    expect(research).toHaveTextContent('Ada Lovelace')
    expect(research).toHaveTextContent('ada@acme.com')
    expect(research).toHaveTextContent('Docker box')
    expect(research).not.toHaveTextContent(/On hold|Paused|Not used yet/)
    const builds = screen.getByRole('row', { name: /Builds/ })
    expect(builds).toHaveTextContent('max@acme.com')
    expect(builds).toHaveTextContent('Not used yet')
    expect(builds).toHaveTextContent('Paused')
    expect(builds).toHaveTextContent('On hold')
  })

  test('an admin erases one, asked first', async () => {
    const deleted = serve([RESEARCH, BUILDS])

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Research of Ada Lovelace' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('Ada Lovelace loses everything in it')
    expect(deleted).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete space' }))

    await waitFor(() => expect(screen.queryByRole('row', { name: /Research/ })).not.toBeInTheDocument())
    expect(deleted).toEqual(['s-1'])
    expect(screen.getByRole('row', { name: /Builds/ })).toBeInTheDocument()
  })

  test("a held person's is said to be kept until the hold is released", async () => {
    serve([BUILDS])

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Builds of max@acme.com' }))

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('its data is kept until the hold is released')
  })

  test('a refusal is shown and nothing is taken off the list', async () => {
    serve([RESEARCH], { error: 'default_space_kept', detail: "This is the person's default space." })

    await userEvent.click(await screen.findByRole('button', { name: 'Delete Research of Ada Lovelace' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete space' }))

    expect(await screen.findByText("This is the person's default space.")).toBeInTheDocument()
    expect(screen.getByRole('row', { name: /Research/, hidden: true })).toBeInTheDocument()
  })

  test('nobody has made one', async () => {
    serve([])

    expect(await screen.findByText('Nobody has made a space')).toBeInTheDocument()
  })
})
