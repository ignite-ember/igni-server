/**
 * The Licence tab of Extensions: whose licence it is,
 * installing one from a file or a paste, and the server's two refusals —
 * not a licence this release accepts (422), and valid but a mounted
 * Secret (409) — shown so an admin knows what to do next.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/render'
import { server } from '../../test/server'
import { NO_LICENCE } from '../../test/handlers'
import { LicenceTab as LicencePage } from '../LicencePage'
import { ExtensionsPage } from '../ExtensionsPage'
import { ServerExtensionsPage } from '../ServerExtensionsPage'

const ME = {
  user_id: 'boss',
  email: 'boss@acmecorp.io',
  full_name: 'The Boss',
  created_at: '2026-01-01T00:00:00Z',
  organizations: [],
  is_super_admin: true,
}

const EXPIRES = '2027-10-29T00:00:00Z'
const GRACE =
  'The licence for Artifacts expired on 29 October 2027. Artifacts keeps working until 27 January 2028 (in 80 days), then becomes read-only. Install a renewed licence file to continue.'

const LICENSED = {
  ...NO_LICENCE,
  installed: true,
  problem: null,
  licence_id: 'IE-2026-0042',
  customer: 'Example Bank N.V.',
  kind: 'commercial',
  issued: '2026-10-29T00:00:00Z',
  modules: NO_LICENCE.modules.map((status) => {
    const licensed = { ...status, licence_id: 'IE-2026-0042', customer: 'Example Bank N.V.', kind: 'commercial' }
    if (status.module === 'codeindex')
      return { ...licensed, state: 'valid', reason: null, users: 100, expires: EXPIRES, days_left: 356, message: null }
    if (status.module === 'artifacts')
      return { ...licensed, state: 'grace', reason: 'lapsed', users: 50, expires: EXPIRES, message: GRACE }
    return {
      ...licensed,
      reason: 'not_licensed',
      message: `${status.message?.split(' is not')[0]} is not licensed on this deployment. The installed licence does not include it.`,
    }
  }),
}

/** A licence file as Ignite Ember sends it. The page only passes it on; the server verifies it. */
const ENVELOPE = { igni_licence: 1, key_id: 'ie-2026', payload: 'eyJmb3JtYXQiOjF9', signature: 'c2lnbmF0dXJl' }

function serve(overview: object = LICENSED) {
  server.use(
    http.get('/v1/portal/me', () => HttpResponse.json(ME)),
    http.get('/v1/portal/licence', () => HttpResponse.json(overview)),
  )
}

function day(value: string) {
  return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
}

describe('Extensions › Licence', () => {
  test('says whose licence it is', async () => {
    serve()

    renderWithProviders(<LicencePage />)

    const licence = await screen.findByLabelText('Installed licence')
    expect(within(licence).getByText('Example Bank N.V.')).toBeInTheDocument()
    expect(within(licence).getByText('IE-2026-0042')).toBeInTheDocument()
    expect(within(licence).getByText('Commercial')).toBeInTheDocument()
    expect(within(licence).getByText(day('2026-10-29T00:00:00Z'))).toBeInTheDocument()

    // Each extension's licence state is the chip on its card under Installed / Available, not repeated here.
    expect(screen.queryByRole('list', { name: 'Paid extensions' })).not.toBeInTheDocument()
  })

  test('says so when no licence is installed', async () => {
    serve(NO_LICENCE)

    renderWithProviders(<LicencePage />)

    expect(await screen.findByText(/No licence is installed\. The free base needs none/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Installed licence')).toBeNull()
  })

  test('says so when the installed file does not verify', async () => {
    serve({
      ...NO_LICENCE,
      installed: true,
      problem: 'invalid_signature',
      modules: NO_LICENCE.modules.map((status) => ({
        ...status,
        reason: 'invalid_signature',
        message: 'CodeIndex is not licensed on this deployment. The installed licence has been altered and is not valid.',
      })),
    })

    renderWithProviders(<LicencePage />)

    expect(await screen.findByText('The installed file is not a valid licence')).toBeInTheDocument()
    expect(screen.getByText(/has been altered and is not valid\. Install the file exactly/)).toBeInTheDocument()
  })

  test('installs a pasted licence, as it was pasted', async () => {
    serve(NO_LICENCE)
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/licence', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(LICENSED)
      }),
    )

    renderWithProviders(<LicencePage />)
    await screen.findByText(/The free base needs none/)
    await userEvent.click(screen.getByText('Paste the contents instead'))
    await userEvent.click(screen.getByRole('textbox', { name: 'Licence contents' }))
    await userEvent.paste(JSON.stringify(ENVELOPE, null, 2))
    await userEvent.click(screen.getByRole('button', { name: 'Install licence' }))

    expect(await screen.findByText('Licence IE-2026-0042 for Example Bank N.V. is installed.')).toBeInTheDocument()
    expect(sent).toEqual(ENVELOPE)
    // The page shows the new licence without asking again.
    expect(within(screen.getByLabelText('Installed licence')).getByText('Example Bank N.V.')).toBeInTheDocument()
  })

  test('installs a chosen file', async () => {
    serve(NO_LICENCE)
    let sent: unknown = null
    server.use(
      http.put('/v1/portal/licence', async ({ request }) => {
        sent = await request.json()
        return HttpResponse.json(LICENSED)
      }),
    )

    renderWithProviders(<LicencePage />)
    await screen.findByText(/The free base needs none/)
    const file = new File([JSON.stringify(ENVELOPE)], 'example-bank.licence.json', { type: 'application/json' })
    expect(screen.getByRole('button', { name: 'Drop the licence file here, or choose it' })).toBeInTheDocument()
    // Choosing (or dropping) the file installs it at once.
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file)

    await expect.poll(() => sent).toEqual(ENVELOPE)
    expect(await screen.findByText('Licence IE-2026-0042 for Example Bank N.V. is installed.')).toBeInTheDocument()
  })

  test('shows why a file was refused, and what to do about it', async () => {
    serve(NO_LICENCE)
    server.use(
      http.put('/v1/portal/licence', () =>
        HttpResponse.json(
          {
            detail: {
              reason: 'invalid_signature',
              message: 'This file is not a licence igni accepts (invalid_signature).',
            },
          },
          { status: 422 },
        ),
      ),
    )

    renderWithProviders(<LicencePage />)
    await screen.findByText(/The free base needs none/)
    await userEvent.click(screen.getByText('Paste the contents instead'))
    await userEvent.click(screen.getByRole('textbox', { name: 'Licence contents' }))
    await userEvent.paste(JSON.stringify(ENVELOPE))
    await userEvent.click(screen.getByRole('button', { name: 'Install licence' }))

    expect(
      await screen.findByText(
        /This file is not a licence igni accepts \(invalid_signature\)\. It has been changed since Ignite Ember signed it/,
      ),
    ).toBeInTheDocument()
  })

  test('says where to install it when the licence is a mounted Secret', async () => {
    serve(NO_LICENCE)
    const message =
      'The licence is valid, but /etc/igni/licence/licence.json cannot be written from here. Install it where the licence is mounted (the licence Secret in Kubernetes) instead.'
    server.use(
      http.put('/v1/portal/licence', () =>
        HttpResponse.json({ detail: { reason: 'licence_path_read_only', message } }, { status: 409 }),
      ),
    )

    renderWithProviders(<LicencePage />)
    await screen.findByText(/The free base needs none/)
    await userEvent.click(screen.getByText('Paste the contents instead'))
    await userEvent.click(screen.getByRole('textbox', { name: 'Licence contents' }))
    await userEvent.paste(JSON.stringify(ENVELOPE))
    await userEvent.click(screen.getByRole('button', { name: 'Install licence' }))

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(screen.getByText('The licence is valid, but was not installed')).toBeInTheDocument()
  })

  test('sends nothing that is not JSON', async () => {
    serve(NO_LICENCE)
    let asked = false
    server.use(
      http.put('/v1/portal/licence', () => {
        asked = true
        return HttpResponse.json(LICENSED)
      }),
    )

    renderWithProviders(<LicencePage />)
    await screen.findByText(/The free base needs none/)
    await userEvent.click(screen.getByText('Paste the contents instead'))
    await userEvent.click(screen.getByRole('textbox', { name: 'Licence contents' }))
    await userEvent.paste('"igni_licence": 1, "key_id"')
    await userEvent.click(screen.getByRole('button', { name: 'Install licence' }))

    expect(await screen.findByText(/That is not JSON/)).toBeInTheDocument()
    expect(asked).toBe(false)
  })

  test('is a tab of Server › All extensions, and not for anybody but a super admin', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(ME)))

    const { unmount } = renderWithProviders(<ServerExtensionsPage />, { route: '/services?tab=licence' })

    expect(await screen.findByRole('button', { name: 'Licence' })).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByRole('button', { name: 'Install licence' })).toBeInTheDocument()
    unmount()

    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false })))
    renderWithProviders(<ServerExtensionsPage />, { route: '/services?tab=licence' })
    expect(await screen.findByText('Super admins only')).toBeInTheDocument()
  })

  test("is no tab of the organisation's Extensions, for a super admin either", async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, role: 'admin', org_id: 'org-acme', org_display_name: 'Acme' })))

    renderWithProviders(<ExtensionsPage />, { route: '/extensions?tab=licence' })

    expect(await screen.findByTestId('org-extensions-scope')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Licence' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Install licence' })).not.toBeInTheDocument()
  })

  test('an organisation admin has no Licence tab, even when asked for it', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json({ ...ME, is_super_admin: false, role: 'admin', org_id: 'org-acme', org_display_name: 'Acme' })))

    renderWithProviders(<ExtensionsPage />, { route: '/extensions?tab=licence' })

    expect(await screen.findByTestId('org-extensions-scope')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Licence' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Install licence' })).not.toBeInTheDocument()
  })
})
