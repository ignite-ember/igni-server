/** The one page frame: a centred 900px column, a fixed header (title, one sentence, the actions) that content fades under. */

import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

export interface Crumb {
  label: string
  to?: string
}

/** One tab of a page with header tabs: the page's title and tabs, worn by the tab's own frame. */
export interface PageFrame {
  title: string
  tabs: ReactNode
}

interface PageShellProps {
  title: ReactNode
  /** One plain sentence saying what the page is for. */
  subtitle?: ReactNode
  /** At most one primary action, top right. */
  actions?: ReactNode
  /** Segmented tabs beside the title (HeaderTabs). */
  tabs?: ReactNode
  /** Icon tools before the action: search, sort, refresh. */
  tools?: ReactNode
  crumbs?: Crumb[]
  /** "Server settings · apply to every organisation" on SERVER pages. */
  serverScope?: boolean
  /** A row under the title that stays with the header (tabs). */
  below?: ReactNode
  narrow?: boolean
  /** A detail page that uses a wide window: the page's column grows to `--measure-wide`. */
  wide?: boolean
  children?: ReactNode
  testId?: string
  /** Escape goes back to the last crumb with a link. */
  onEscape?: () => void
}

export function ScopeStrip() {
  return <p className="scope-strip">Server settings · apply to every organisation</p>
}

export function PageShell({ title, subtitle, actions, tabs, tools, crumbs, serverScope, below, narrow, wide, children, testId, onEscape }: PageShellProps) {
  useEffect(() => {
    if (!onEscape) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const target = e.target as HTMLElement | null
      if (target?.closest('input, textarea, select, [role="dialog"], [role="alertdialog"], [role="menu"]')) return
      onEscape()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEscape])

  return (
    <div className={wide ? 'page page--wide' : 'page'} data-testid={testId}>
      <header className="page-head">
        {/* The app's floating header row: the crumbs live here, the title below. */}
        <div className="app-header">
          {serverScope && !(crumbs && crumbs.length > 0) && <ScopeStrip />}
          {crumbs && crumbs.length > 0 && (
            <nav aria-label="Breadcrumbs">
              <ol className="page-crumbs">
                {crumbs.map((c) => (
                  <li key={c.label}>{c.to ? <Link to={c.to}>{c.label}</Link> : <span aria-current="page">{c.label}</span>}</li>
                ))}
              </ol>
            </nav>
          )}
        </div>
        <div className="page-head-inner">
          <div className="page-title-row">
            <div className="page-title-group">
              <h1 className="page-title">{title}</h1>
              {tabs}
            </div>
            {(tools || actions) && (
              <div className="page-actions">
                {tools}
                {actions}
              </div>
            )}
          </div>
          {subtitle && <p className="page-subtitle">{subtitle}</p>}
          {below && <div style={{ marginTop: 'var(--space-6)' }}>{below}</div>}
        </div>
      </header>
      <div className={narrow ? 'page-measure page-measure--narrow' : 'page-measure'}>{children}</div>
    </div>
  )
}

export function PageLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="page-loading" role="status">
      <span className="ui-spinner" aria-hidden="true" />
      {label}
    </div>
  )
}
