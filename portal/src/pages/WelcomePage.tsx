/**
 * Welcome: what a new person does next. An admin gets the setup
 * checklist; everybody gets the desktop app, and developers the CLI.
 */

import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import { SetupChecklist } from '../components/home/SetupChecklist'
import { setupSteps } from '../components/home/setupSteps'
import { DOWNLOAD_URL } from '../components/layout/sidebarResources'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useGroups } from '../hooks/useGroups'
import type { TeamMemberList, UserMe } from '../types'
import { Button } from '../ui/Button'
import { CodeBlock } from '../ui/CodeBlock'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { PageShell } from '../ui/PageShell'

export function WelcomePage() {
  useDocumentTitle('Welcome')
  const navigate = useNavigate()
  const { activeOrg } = useOrg()
  const me = useQuery({ queryKey: ['me'], queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data) })
  const isAdmin = activeOrg?.role === 'admin'
  const team = useQuery({
    queryKey: ['team-members'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
    enabled: isAdmin,
  })
  const groups = useGroups(0)
  const orgName = activeOrg?.display_name ?? me.data?.org_display_name ?? 'Your organisation'

  return (
    <PageShell title="Welcome to igni" subtitle={`${orgName} is ready. Here's how to get started.`} testId="welcome">
      {isAdmin && (
        <DetailSection title={`Set up ${orgName}`}>
          <SetupChecklist
            steps={setupSteps({
              modelWorking: null,
              customGroups: groups.data ? groups.data.groups.filter((g) => !g.is_default).length : null,
              othersInTeam: team.data ? Math.max(0, team.data.members.length - 1) : null,
            })}
          />
        </DetailSection>
      )}

      <DetailSection title="Use igni">
        <div className="entity-card" style={{ background: 'var(--bg-inset)' }}>
          <span className="entity-glyph" aria-hidden="true">
            <Icon name="monitor" />
          </span>
          <span className="entity-body">
            <span className="entity-name">Desktop app</span>
            <span className="entity-desc">Where you chat with igni and its agents work. Sign in with this account.</span>
          </span>
          <a className="button button--secondary button--sm" href={DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
            Install the app
            <Icon name="external" size={12} />
          </a>
        </div>

        <details className="disclosure">
          <summary>For developers: the command line</summary>
          <div className="form-stack" style={{ gap: 'var(--space-4)' }}>
            <p className="small muted" style={{ margin: 0 }}>
              The command-line package is called ignite-ember; it installs the <code>igni</code> command.
            </p>
            <span className="tiny faint">macOS / Linux (Homebrew)</span>
            <CodeBlock code="brew install ignite-ember/tap/ignite-ember" />
            <span className="tiny faint">Any platform (Python 3.12 or later)</span>
            <CodeBlock code="pip install ignite-ember" />
            {/* `/login` is a slash command inside the session, not a shell argument: two steps. */}
            <span className="tiny faint">Then start it</span>
            <CodeBlock code="igni" />
            <p className="small muted" style={{ margin: 0 }}>
              Then type <code>/login</code> at the prompt. A browser tab opens; confirm and this computer is paired.
            </p>
          </div>
        </details>
      </DetailSection>

      <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
        <Button variant="primary" onClick={() => navigate('/dashboard')}>
          Continue to dashboard
        </Button>
      </div>
    </PageShell>
  )
}
