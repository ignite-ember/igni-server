import { describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom'
import { CLIAuthPage } from '../CLIAuthPage'
import client from '../../api/client'

vi.mock('../useAuth', () => ({ useAuth: () => ({ login: vi.fn(), isAuthenticated: true }) }))

/**
 * The conditional-hooks crash, as a regression test.
 *
 * `if (!port) return …` used to sit above this component's `useRef` and
 * `useCallback`, so the number of hooks React saw depended on a query
 * parameter. Going from `?port=51234` to no port re-renders the same
 * component instance with two fewer hooks, and React throws "Rendered
 * fewer hooks than expected. This may be caused by an accidental early
 * return statement."
 *
 * eslint's `react-hooks/rules-of-hooks` had been reporting it for as long
 * as it has existed in this file; nothing ran eslint in CI.
 */
function renderAt(search: string) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[`/cli-auth${search}`]}>
          <Routes>
            <Route path="/cli-auth" element={<CLIAuthPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    </>,
  )
}

describe('CLIAuthPage', () => {
  it('explains itself when the port is missing', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({ data: { organizations: [] } } as never)

    renderAt('')

    await waitFor(() => expect(screen.getByText('This link is incomplete')).toBeTruthy())
  })

  it('survives losing the port on a same-route navigation', async () => {
    // The crash. One router, one component instance, two renders — with
    // the parameter and then without. `rerender` with a fresh
    // MemoryRouter was the first attempt and proved nothing: a new
    // router remounts the tree, which is the one case that was never
    // broken.
    vi.spyOn(client, 'get').mockResolvedValue({ data: { organizations: [] } } as never)

    const router = createMemoryRouter(
      [{ path: '/cli-auth', element: <CLIAuthPage /> }],
      { initialEntries: ['/cli-auth?port=51234'] },
    )

    render(
      <>
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </>,
    )

    await act(async () => {
      await router.navigate('/cli-auth')
    })

    await waitFor(() => expect(screen.getByText('This link is incomplete')).toBeTruthy())
  })

  it('auto-selects a single organization once, and not again after it fails', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({
      data: { organizations: [{ id: 'org-1', slug: 'acme', display_name: 'Acme', role: 'admin' }] },
    } as never)
    const post = vi.spyOn(client, 'post').mockRejectedValue(new Error('boom'))

    renderAt('?port=51234')

    await waitFor(() => expect(screen.getByText('Failed to generate CLI token. Please try again.')).toBeTruthy())
    expect(post).toHaveBeenCalledTimes(1)
    expect(post).toHaveBeenCalledWith('/cli/token', { org_id: 'org-1' })
  })

  // A third test lived here and has been removed. It asserted on the
  // shape of the source — that every conditional return appears after
  // the last hook call — and when the fix was reverted to check that the
  // tests bite, it passed: the regex expected `return (` and the
  // sabotage wrote `return <div>`. eslint's `react-hooks/rules-of-hooks`
  // checks the same property properly, and now runs in CI, so a weaker
  // second copy of that rule is worse than none.

  it('hands a one-time code to igni on 127.0.0.1, never the token, and says it is connected', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({
      data: { organizations: [{ id: 'org-1', slug: 'acme', display_name: 'Acme', role: 'admin' }] },
    } as never)
    vi.spyOn(client, 'post').mockResolvedValue({ data: { handoff_code: 'c/1 2', access_token: 'secret' } } as never)
    const original = window.location
    const fake = { href: '' } as Location
    Object.defineProperty(window, 'location', { configurable: true, value: fake })
    try {
      renderAt('?port=51234')

      await waitFor(() => expect(screen.getByText("You're connected")).toBeTruthy())
      expect(fake.href).toBe('http://127.0.0.1:51234/callback?code=c%2F1%202')
      expect(fake.href).not.toContain('secret')
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original })
    }
  })

  it('offers each organisation as a card saying the role, not the slug, and connects the one picked', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({
      data: {
        organizations: [
          { id: 'org-1', slug: 'acme', display_name: 'Acme', role: 'admin' },
          { id: 'org-2', slug: 'globex', display_name: 'Globex', role: 'member' },
        ],
      },
    } as never)
    const post = vi.spyOn(client, 'post').mockReturnValue(new Promise(() => {}) as never)

    renderAt('?port=51234')

    const globex = await screen.findByRole('button', { name: /Globex/ })
    expect(globex).toHaveTextContent('Member')
    expect(screen.getByRole('button', { name: /Acme/ })).toHaveTextContent('Admin')
    expect(screen.queryByText(/globex ·/)).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Connect igni to an organisation' })).toBeTruthy()
    globex.click()
    await waitFor(() => expect(post).toHaveBeenCalledWith('/cli/token', { org_id: 'org-2' }))
    await waitFor(() => expect(globex.querySelector('.ui-spinner')).not.toBeNull())
    expect(screen.getByRole('button', { name: /Acme/ }).querySelector('.ui-spinner')).toBeNull()
  })

  it('shows the igni mark, the cat without eyes', async () => {
    vi.spyOn(client, 'get').mockResolvedValue({ data: { organizations: [] } } as never)
    renderAt('')
    await waitFor(() => expect(screen.getByRole('img', { name: 'igni' })).toHaveAttribute('src', '/favicon.svg'))
  })
})
