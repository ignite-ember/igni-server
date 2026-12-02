/** The signed-out frame: the mark, one title, a muted line, the card, one footer line. */

import type { ReactNode } from 'react'

import { IgniLogo } from '../components/IgniLogo'

interface AuthShellProps {
  title: ReactNode
  /** Defaults to this server's host. */
  subtitle?: ReactNode
  caption?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  testId?: string
  /** Render the body without the card (a success or an error state). */
  bare?: boolean
}

export function AuthShell({ title, subtitle, caption, footer, children, testId, bare = false }: AuthShellProps) {
  return (
    <main className="auth-shell" data-testid={testId}>
      <div className="auth-head">
        <IgniLogo size={40} />
        {caption && <span className="auth-caption">{caption}</span>}
        <h1 className="auth-title">{title}</h1>
        <p className="auth-subtitle">{subtitle ?? window.location.host}</p>
      </div>
      {children !== undefined && (bare ? <div className="auth-card" style={{ background: 'transparent', padding: 0 }}>{children}</div> : <div className="auth-card">{children}</div>)}
      {footer && <p className="auth-foot">{footer}</p>}
    </main>
  )
}
