/**
 * Unchecked mode for a group: one switch on the group's page, off by
 * default, saved as it flips, with what it removes said while it is on.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor } from '@testing-library/react'
import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { GroupUnchecked } from '../GroupUnchecked'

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

describe('GroupUnchecked', () => {
  test('off by default, and says nothing about what it removes', () => {
    renderWithProviders(<GroupUnchecked groupId="g-1" current={undefined} isAdmin />)

    expect(screen.getByRole('switch', { name: 'Allow unchecked mode' })).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText(/no check at all/)).not.toBeInTheDocument()
  })

  test('an admin turns it on inline, with no dialog', async () => {
    const sent = recordPatches()
    renderWithProviders(<GroupUnchecked groupId="g-1" current={false} isAdmin />)

    await userEvent.click(screen.getByRole('switch', { name: 'Allow unchecked mode' }))

    await waitFor(() => expect(sent).toEqual([{ allow_unchecked: true }]))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('on, it says plainly what it removes, and turns off the same way', async () => {
    const sent = recordPatches()
    renderWithProviders(<GroupUnchecked groupId="g-1" current isAdmin />)

    expect(screen.getByText(/no check at all/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('switch', { name: 'Allow unchecked mode' }))

    await waitFor(() => expect(sent).toEqual([{ allow_unchecked: false }]))
  })

  test('a refusal is shown', async () => {
    recordPatches(() => HttpResponse.json({ detail: 'nope' }, { status: 403 }))
    renderWithProviders(<GroupUnchecked groupId="g-1" current={false} isAdmin />)

    await userEvent.click(screen.getByRole('switch', { name: 'Allow unchecked mode' }))

    expect(await screen.findByRole('alert')).toBeInTheDocument()
  })

  test('someone who is not an admin reads it but has no switch', () => {
    renderWithProviders(<GroupUnchecked groupId="g-1" current isAdmin={false} />)

    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.getByText('Allowed')).toBeInTheDocument()
  })
})
