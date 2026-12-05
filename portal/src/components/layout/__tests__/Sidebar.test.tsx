/**
 * The sidebar: who sees which rows, the org switcher's actions by role,
 * and the account menu at its foot.
 */
import { describe, expect, test } from 'vitest'
import { http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { screen, waitFor, within } from '@testing-library/react'
import { Route, Routes } from 'react-router-dom'

import { renderWithProviders } from '../../../test/render'
import { server } from '../../../test/server'
import { Sidebar } from '../Sidebar'
import { navRowCurrent } from '../sidebarNav'
import { NAV_SECTIONS, visibleSections } from '../sidebarNav'

function meResponse(role: 'admin' | 'member', isSuperAdmin = false) {
  return {
    is_super_admin: isSuperAdmin,
    user_id: 'demo-user-001',
    email: 'alex@ember.sh',
    full_name: 'Alex Chen',
    created_at: '2026-01-01T00:00:00Z',
    role: 'admin',
    pending_email: null,
    auth_provider: 'email',
    org_id: 'demo-org-001',
    org_slug: 'demo',
    org_display_name: 'Demo Org',
    organizations: [
      { id: 'demo-org-001', slug: 'demo', display_name: 'Demo Org', role },
      { id: 'org-b', slug: 'b', display_name: 'Org B', role: 'member' },
    ],
  }
}

async function navLabels(): Promise<string[]> {
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' })
  await within(nav).findByRole('link', { name: 'Team' })
  return within(nav)
    .getAllByRole('link')
    .map((a) => a.textContent ?? '')
}

describe('who sees which rows', () => {
  test('a member sees the shared rows and none of the admin or server ones', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await waitFor(async () =>
      expect(await navLabels()).toEqual(['Home', 'Team', 'Groups', 'Models & limits', 'Cloud workspaces']),
    )
    expect(screen.queryByText('Server')).not.toBeInTheDocument()
  })

  test('an org admin also gets Apps and Activity & compliance, but no Server section', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin'))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await waitFor(async () =>
      expect(await navLabels()).toEqual([
        'Home',
        'Team',
        'Groups',
        'Models & limits',
        'Apps',
        'Extensions',
        'Cloud workspaces',
        'Activity & compliance',
      ]),
    )
    expect(screen.queryByText('Server')).not.toBeInTheDocument()
  })

  test('a super admin gets the Server section, set apart with an "All organisations" scope chip', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member', true))))
    renderWithProviders(<Sidebar />)
    const heading = await screen.findByRole('heading', { name: /Server/ })
    expect(heading).toHaveTextContent('All organisations')
    expect(heading.closest('.sidebar-zone--server')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'Organisations' })).toHaveAttribute('href', '/organisations')
    expect(screen.getByRole('link', { name: 'Super admins' })).toHaveAttribute('href', '/super-admins')
    // The organisation's Extensions row is this organisation's alone, a super admin's too, even as a member here.
    const extensions = screen.getByRole('link', { name: 'Extensions' })
    expect(extensions).toHaveAttribute('href', '/extensions')
    expect(extensions.closest('.sidebar-zone--server')).toBeNull()
    // The server's side of extensions is its own row in the Server section.
    const allExtensions = screen.getByRole('link', { name: 'All extensions' })
    expect(allExtensions).toHaveAttribute('href', '/services')
    expect(allExtensions.closest('.sidebar-zone--server')).not.toBeNull()
    // The cloud's own components are not extensions: their own row, right after All extensions, in the Server section.
    const platform = screen.getByRole('link', { name: 'Platform' })
    expect(platform).toHaveAttribute('href', '/platform')
    expect(platform.closest('.sidebar-zone--server')).not.toBeNull()
    const serverRows = NAV_SECTIONS.find((s) => s.id === 'server')?.items.map((i) => i.path) ?? []
    expect(serverRows).not.toContain('extensions')
    expect(serverRows.indexOf('platform')).toBe(serverRows.indexOf('services') + 1)
    expect(screen.getByRole('link', { name: 'All models & limits' })).toHaveAttribute('href', '/inference')
    expect(screen.getByRole('link', { name: 'Models & limits' })).toHaveAttribute('href', '/models')
    // Running across organisations lives here and nowhere in an organisation's own rows.
    expect(screen.getByRole('link', { name: 'Run across organisations' })).toHaveAttribute('href', '/server-commands')
    expect(screen.getByRole('link', { name: 'Run across organisations' }).closest('.sidebar-zone--server')).not.toBeNull()
    // Licence folds into All extensions, Server limits into Models & limits.
    expect(screen.queryByRole('link', { name: 'Licence' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Server limits' })).not.toBeInTheDocument()
    // A super admin who is a member of the org still does not get its admin rows.
    expect(screen.queryByRole('link', { name: 'Activity & compliance' })).not.toBeInTheDocument()
  })

  test('the rules hold as data too', () => {
    const labels = (sections: ReturnType<typeof visibleSections>) => sections.flatMap((s) => s.items.map((i) => i.label))
    expect(labels(visibleSections(false, false))).not.toContain('Apps')
    expect(labels(visibleSections(true, false))).toContain('Apps')
    // An org admin approves extensions for the organisation; a member does not see the row.
    expect(visibleSections(true, false)[0].items.map((i) => i.path)).toContain('extensions')
    expect(visibleSections(false, false)[0].items.map((i) => i.path)).not.toContain('extensions')
    // A super admin who is only a member here still decides for it, in the organisation's section; the server's side is apart.
    expect(visibleSections(false, true)[0].items.map((i) => i.path)).toContain('extensions')
    expect(visibleSections(false, true)[0].items.map((i) => i.path)).not.toContain('services')
    expect(visibleSections(false, true).find((s) => s.id === 'server')?.items.map((i) => i.path)).toContain('services')
    expect(visibleSections(true, false).flatMap((s) => s.items).map((i) => i.path)).not.toContain('services')
    expect(visibleSections(false, true)[0].items.map((i) => i.path)).not.toContain('compliance')
    expect(visibleSections(true, false).map((s) => s.id)).not.toContain('server')
    expect(visibleSections(false, true).map((s) => s.id)).toContain('server')
    expect(labels(visibleSections(true, false))).not.toContain('Run across organisations')
    expect(labels(visibleSections(false, false))).not.toContain('Run across organisations')
    expect(labels(visibleSections(false, true))).toContain('Run across organisations')
    expect(labels(visibleSections(true, false))).not.toContain('Platform')
    expect(labels(visibleSections(false, true))).toContain('Platform')
    expect(NAV_SECTIONS.find((s) => s.id === 'org')?.items.map((i) => i.path)).not.toContain('server-commands')
  })

  test('no two rows share a label or an icon', () => {
    const items = NAV_SECTIONS.flatMap((s) => s.items)
    expect(new Set(items.map((i) => i.label)).size).toBe(items.length)
    expect(new Set(items.map((i) => i.icon)).size).toBe(items.length)
    expect(new Set(items.map((i) => i.path)).size).toBe(items.length)
  })
})

describe('the current row', () => {
  test('the open page is marked, whatever its tab', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin'))))
    renderWithProviders(<Sidebar />, { route: '/cloud-workspaces?tab=access' })
    expect(await screen.findByRole('link', { name: 'Cloud workspaces' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Home' })).not.toHaveAttribute('aria-current')
  })

  test('a sub-page lights its section row', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin'))))
    renderWithProviders(<Sidebar />, { route: '/groups/g-1/edit' })
    expect(await screen.findByRole('link', { name: 'Groups' })).toHaveAttribute('aria-current', 'page')
  })

  test("an extension's page lights the organisation's Extensions, and its registration All extensions", async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin', true))))
    const { unmount } = renderWithProviders(<Sidebar />, { route: '/extensions/client-codeindex' })
    expect(await screen.findByRole('link', { name: 'Extensions' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'All extensions' })).not.toHaveAttribute('aria-current')
    unmount()

    renderWithProviders(<Sidebar />, { route: '/services/client-codeindex' })
    expect(await screen.findByRole('link', { name: 'All extensions' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Extensions' })).not.toHaveAttribute('aria-current')
  })
})

describe('the org switcher', () => {
  test('an admin can rename and delete; only a super admin can create', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin'))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    const menu = await screen.findByRole('menu', { name: 'Organisations' })
    expect(within(menu).getByRole('menuitemradio', { name: /Demo Org/ })).toHaveAttribute('aria-checked', 'true')
    expect(within(menu).getByRole('menuitemradio', { name: /Org B/ })).toHaveAttribute('aria-checked', 'false')
    expect(within(menu).getByRole('menuitem', { name: 'Rename' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'Delete' })).toBeInTheDocument()
    expect(within(menu).queryByText(/Create organisation/i)).not.toBeInTheDocument()
  })

  test("Rename opens the organisation's own page", async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin', true))))
    renderWithProviders(
      <Routes>
        <Route path="/team" element={<Sidebar />} />
        <Route path="/organisations/:orgId" element={<p>The organisation page</p>} />
      </Routes>,
      { route: '/team' },
    )
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Rename' }))
    expect(await screen.findByText('The organisation page')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  test('Create organisation opens its page', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member', true))))
    renderWithProviders(
      <Routes>
        <Route path="/team" element={<Sidebar />} />
        <Route path="/organisations/new" element={<p>The create page</p>} />
      </Routes>,
      { route: '/team' },
    )
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Create organisation' }))
    expect(await screen.findByText('The create page')).toBeInTheDocument()
  })

  test('a member gets neither', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).queryByText('Rename')).not.toBeInTheDocument()
    expect(within(menu).queryByText('Delete')).not.toBeInTheDocument()
  })

  test('a super admin can create organisations', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member', true))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    expect(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Create organisation' })).toBeInTheDocument()
  })

  test('choosing another organisation switches to it', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('admin'))))
    renderWithProviders(<Sidebar />)
    await screen.findByText('Demo Org')
    await userEvent.click(screen.getByRole('button', { name: /Switch organization/i }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /Org B/ }))
    expect(await screen.findByText('Org B', { selector: '.sidebar-row-title' })).toBeInTheDocument()
  })
})

describe('the account menu', () => {
  test('sits at the foot with Your account, help, the theme and Sign out', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))))
    renderWithProviders(
      <Routes>
        <Route path="/" element={<Sidebar />} />
        <Route path="/settings" element={<p>account page</p>} />
      </Routes>,
    )
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }))
    const menu = await screen.findByRole('menu', { name: 'Account' })
    expect(within(menu).getByRole('menuitem', { name: /Documentation/ })).toHaveAttribute('target', '_blank')
    expect(within(menu).getByText(/Signed in as/)).toHaveTextContent('Signed in as Alex Chen · Demo Org')
    expect(within(menu).getByRole('menuitem', { name: 'Theme: system · click for light' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: 'Delete account' })).toBeInTheDocument()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Your account' }))
    expect(await screen.findByText('account page')).toBeInTheDocument()
  })

  test('the Appearance toggle cycles system, light, dark, as in the app', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))))
    renderWithProviders(<Sidebar />)
    await userEvent.click(await screen.findByRole('button', { name: /Account menu/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Theme: system · click for light' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Theme: light · click for dark' }))
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Theme: dark · click for system' }))
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })

  test('Escape closes it and hands focus back to the chip', async () => {
    server.use(http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))))
    renderWithProviders(<Sidebar />)
    const chip = await screen.findByRole('button', { name: /Account menu/ })
    await userEvent.click(chip)
    await screen.findByRole('menu', { name: 'Account' })
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu', { name: 'Account' })).not.toBeInTheDocument()
    expect(chip).toHaveFocus()
  })

  test('names the licensee at its foot, for everybody', async () => {
    server.use(
      http.get('/v1/portal/me', () => HttpResponse.json(meResponse('member'))),
      http.get('/v1/portal/licence/notice', () =>
        HttpResponse.json({ warnings: [], customer: 'Example Bank N.V.', licence_id: 'IE-2026-0042' }),
      ),
    )
    renderWithProviders(<Sidebar />)
    expect(await screen.findByText(/Licensed to Example Bank N\.V\./)).toBeInTheDocument()
  })
})

describe('which row is lit', () => {
  const models = { label: 'Models & limits', path: 'models', icon: 'sparkle' as const, owns: ['inference/nodes'] }
  const all = { label: 'All models & limits', path: 'inference', icon: 'plug' as const, exact: true }

  test("an organisation's connection pages light its Models & limits, not the server's overview", () => {
    expect(navRowCurrent(models, '/inference/nodes/minimax-1/edit')).toBe(true)
    expect(navRowCurrent(models, '/inference/nodes/minimax-1/models/gpt-5')).toBe(true)
    expect(navRowCurrent(all, '/inference/nodes/minimax-1/edit')).toBe(false)
  })

  test("the server's overview lights only on its own page", () => {
    expect(navRowCurrent(all, '/inference')).toBe(true)
    expect(navRowCurrent(models, '/inference')).toBe(false)
    expect(navRowCurrent(models, '/models')).toBe(true)
  })
})
