/**
 * ProfileForm — the piece of the Settings page outside the
 * (already-tested) AIPoolCard.
 */
import { describe, expect, test, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { AppearanceSection, ProfileForm } from '../SettingsPage'
import type { UserMe } from '../../types'

const BASE_USER: UserMe = {
  user_id: 'u1',
  email: 'old@ember.sh',
  full_name: 'Old Name',
  created_at: '2026-01-01T00:00:00Z',
  role: 'admin',
  org_id: 'org-1',
  organizations: [{ id: 'org-1', slug: 'demo', display_name: 'Demo', role: 'admin' }],
}

describe('ProfileForm', () => {
  function recordPatches(answer?: () => Response) {
    const sent: Record<string, unknown>[] = []
    server.use(
      http.patch('/v1/portal/me', async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>
        sent.push(body)
        return answer ? answer() : HttpResponse.json({ ...BASE_USER, ...body })
      }),
    )
    return sent
  }

  test('renders current name and email as rows, with no Save button at all', async () => {
    renderWithProviders(<ProfileForm user={BASE_USER} />)

    expect(screen.getByRole('textbox', { name: 'Full name' })).toHaveValue('Old Name')
    expect(screen.getByText('old@ember.sh')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: /email/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument()
    expect(screen.getByText('Ask a server admin to change your email.')).toBeInTheDocument()
  })

  test('leaving the name field PATCHes /portal/me with the new name and says Saved', async () => {
    const sent = recordPatches()
    renderWithProviders(<ProfileForm user={BASE_USER} />)

    const nameInput = screen.getByRole('textbox', { name: 'Full name' })
    await userEvent.clear(nameInput)
    await userEvent.type(nameInput, 'New Name')
    expect(sent).toEqual([])
    await userEvent.tab()

    await vi.waitFor(() => expect(sent).toEqual([{ full_name: 'New Name' }]))
    expect(await screen.findByText(/^Saved$/i)).toBeInTheDocument()
  })

  test('Enter saves it too, and only once', async () => {
    const sent = recordPatches()
    renderWithProviders(<ProfileForm user={BASE_USER} />)

    await userEvent.type(screen.getByRole('textbox', { name: 'Full name' }), 'r{Enter}')
    await vi.waitFor(() => expect(sent).toEqual([{ full_name: 'Old Namer' }]))
    await userEvent.tab()
    expect(sent).toHaveLength(1)
  })

  test('leaving it unchanged sends nothing', async () => {
    const sent = recordPatches()
    renderWithProviders(<ProfileForm user={BASE_USER} />)

    await userEvent.click(screen.getByRole('textbox', { name: 'Full name' }))
    await userEvent.tab()

    expect(sent).toEqual([])
  })

  test.skip('shows pending-email caption when user has a pending email change', async () => {
    // The email field is read-only and the email-change flow lives
    // elsewhere. Re-enable this (and restore the caption) if the in-form
    // email change ships again.
    renderWithProviders(<ProfileForm user={{ ...BASE_USER, pending_email: 'new@ember.sh' }} />)

    expect(screen.getByText(/Verification sent to/i)).toBeInTheDocument()
  })

  test('a failed save says so beside the row', async () => {
    recordPatches(() => new HttpResponse(null, { status: 500 }))
    renderWithProviders(<ProfileForm user={BASE_USER} />)

    await userEvent.type(screen.getByRole('textbox', { name: 'Full name' }), 'x')
    await userEvent.tab()

    expect(await screen.findByRole('alert')).toHaveTextContent(/Failed to update your name/i)
  })
})

describe('the theme', () => {
  test('System, Light and Dark apply at once, say Saved, and set the page theme', async () => {
    renderWithProviders(<AppearanceSection />)

    const group = screen.getByRole('group', { name: 'Theme' })
    expect(within(group).getByRole('button', { name: 'System' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(within(group).getByRole('button', { name: 'Light' }))

    expect(within(group).getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true')
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    expect(await screen.findByText('Saved')).toBeInTheDocument()

    await userEvent.click(within(group).getByRole('button', { name: 'System' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })
})

describe('the sign-in method', () => {
  test('an SSO account says how it signs in; a password account shows nothing', async () => {
    const { unmount } = renderWithProviders(<ProfileForm user={{ ...BASE_USER, auth_provider: 'google' }} />)
    expect(screen.getByText(/Signed in with Google/)).toBeInTheDocument()
    unmount()
    renderWithProviders(<ProfileForm user={{ ...BASE_USER, auth_provider: 'email' }} />)
    expect(screen.queryByText(/Signed in with/)).not.toBeInTheDocument()
  })
})
