/**
 * The portal is the portal: its `/` opens the dashboard, and the public
 * site's pages are not here.
 *
 * Until 2026-10-31 this bundle was also the public site, behind a
 * `VITE_PUBLIC_SITE=1` build flag — the landing page with its prices
 * and booking links, the product pages and the documentation. They
 * moved to their own repository (igni-site) before the server was
 * published, along with the `/old` and `/alt` redirects (DEC-12) and
 * the tests for them. What is asserted here is that nothing of the site
 * came back:
 *
 * 1. `/` goes to the portal, never to a sales page.
 * 2. `/docs` is not routed: the documentation is published at
 *    igni.sh, and the sidebar links there.
 * 3. The route table names no site page and reads no site flag.
 *
 * `App` is rendered directly rather than through `renderWithProviders`,
 * because it brings its own `BrowserRouter` — two routers nested is an
 * invariant violation, and the point is to exercise the real route
 * table rather than a copy of it that could disagree.
 */
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import App from '../../App'

// `import.meta.url` is not a file: URL under the jsdom environment, so the
// path is resolved from the vitest working directory (`portal/`) instead.
const APP_SOURCE = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8')

describe('a self-hosted install', () => {
  beforeEach(() => {
    window.history.pushState({}, '', '/')
  })

  test('opens on its own portal, not on a sales page', async () => {
    render(<App />)

    await vi.waitFor(() => expect(window.location.pathname).not.toBe('/'))
    expect(screen.queryByRole('heading', { name: /inside your network/i })).not.toBeInTheDocument()
  })

  test('does not serve the documentation itself', async () => {
    window.history.pushState({}, '', '/docs')
    render(<App />)

    await vi.waitFor(() => expect(window.location.pathname).not.toMatch(/^\/docs/))
  })
})

describe('old addresses keep working', () => {
  beforeEach(() => {
    localStorage.setItem('igni_token', 'tok-routes')
  })

  test.each([
    ['/run-limits', '/groups', '?tab=limits'],
    ['/agent-limits', '/groups', '?tab=limits'],
    ['/erasures', '/compliance', '?tab=retention'],
    ['/vm-profiles', '/cloud-workspaces', '?tab=profiles'],
    ['/vm-profiles?org=o2', '/cloud-workspaces', '?org=o2&tab=profiles'],
    ['/vm-commands', '/cloud-workspaces', '?tab=commands'],
    ['/vm-credentials', '/cloud-workspaces', '?tab=access'],
    ['/api-keys', '/settings', '?tab=keys'],
    // The licence is the server's: a tab of Server › All extensions.
    ['/licence', '/services', '?tab=licence'],
    ['/cloud-limits', '/inference', '?tab=limits'],
  ])('%s goes to %s%s', async (from, to, search) => {
    window.history.pushState({}, '', from)
    render(<App />)

    await vi.waitFor(() => expect(window.location.pathname).toBe(to))
    expect(window.location.search).toBe(search)
  })

  test("the server's Extensions and the organisation's are both pages, neither sent to the other", () => {
    expect(APP_SOURCE).toContain('path="services" element={<ServerExtensionsPage />}')
    expect(APP_SOURCE).toContain('path="services/:clientId" element={<ServerExtensionPage />}')
    expect(APP_SOURCE).toContain('path="extensions" element={<ExtensionsPage />}')
    expect(APP_SOURCE).toContain('path="extensions/:clientId" element={<ExtensionDetailPage />}')
    expect(APP_SOURCE).not.toContain('<MovedTo to="/extensions"')
  })

  test('the new names and the kept ones are all routes', () => {
    for (const path of ['"models"', '"agent-limits"', '"run-limits"', '"inference"', '"services"', '"services/:clientId"', '"extensions"', '"extensions/:clientId"', '"platform"', '"platform/:clientId"', '"cloud-workspaces"', '"vm-profiles"', '"vm-commands"', '"vm-credentials"', '"cloud-limits"', '"api-keys"', '"licence"', '"erasures"', '"settings"', '"compliance"']) {
      expect(APP_SOURCE, path).toContain(`path=${path}`)
    }
  })
})

describe('the route table itself', () => {
  test('names none of the public site pages', () => {
    for (const page of ['LandingPage', 'ProductPage', 'DocsPage', 'DocArticlePage', 'DownloadPage']) {
      expect(APP_SOURCE, page).not.toContain(page)
    }
  })

  test('has no public-site build flag', () => {
    expect(APP_SOURCE).not.toContain('PUBLIC_SITE')
  })

  test('the site pages are gone from the repository', () => {
    const pages = import.meta.glob('../*.tsx')

    for (const page of ['LandingPage', 'LandingPageOld', 'ProductPage', 'DocsPage', 'DocArticlePage']) {
      expect(Object.keys(pages)).not.toContain(`../${page}.tsx`)
    }
    // Guards the glob: a pattern that matched nothing would pass above.
    expect(Object.keys(pages)).toContain('../DashboardPage.tsx')
  })
})
