/**
 * Home: is the organisation set up, and is it healthy? An admin sees the
 * setup checklist until it is done; everyone sees three quiet tiles, and
 * usage once there is some.
 */

import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import { AreaChart } from '../components/charts/AreaChart'
import { SetupChecklist } from '../components/home/SetupChecklist'
import { setupIncomplete, setupSteps } from '../components/home/setupSteps'
import { INFERENCE_STATUS_KEY } from '../components/inference/fleet'
import { teamAiStatus } from '../components/inference/teamAiStatus'
import { DOCS_URL } from '../components/layout/sidebarResources'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useGroups } from '../hooks/useGroups'
import type { InferenceStatus, TeamMemberList, UsageDataPoint, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusDot } from '../ui/StatusDot'
import { formatTokens } from '../utils/formatTokens'

interface UsageResponse {
  data: UsageDataPoint[]
  total_tokens: number
  total_input_tokens: number
  total_output_tokens: number
  total_requests: number
}

export function DashboardPage() {
  useDocumentTitle('Dashboard', 'Is your organisation set up, and is it working?')
  const { activeOrg } = useOrg()
  const userQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
  })
  const isAdmin = userQuery.data?.role === 'admin'
  const [scope, setScope] = useState<'personal' | 'team'>('personal')
  const effectiveScope = isAdmin ? scope : 'personal'

  const usageQuery = useQuery({
    queryKey: ['usage', 30, effectiveScope],
    queryFn: () =>
      client.get<UsageResponse>('/portal/usage', { params: { days: 30, scope: effectiveScope } }).then((r) => r.data),
    placeholderData: keepPreviousData,
  })
  const teamQuery = useQuery({
    queryKey: ['team-members'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const inferenceQuery = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    enabled: userQuery.data !== undefined,
  })
  const groupsQuery = useGroups(0)
  const inferenceHidden = isAxiosError(inferenceQuery.error) && inferenceQuery.error.response?.status === 403

  const orgName = activeOrg?.display_name ?? userQuery.data?.org_display_name ?? 'Your organisation'

  if (userQuery.isLoading) {
    return (
      <PageShell title="Dashboard" testId="dashboard">
        <PageLoading />
      </PageShell>
    )
  }

  const members = teamQuery.data?.members ?? []
  const active = members.filter((m) => m.status === 'active').length
  const invited = members.filter((m) => m.status === 'invited').length
  const ai = inferenceQuery.data ? teamAiStatus(inferenceQuery.data) : null

  const facts = {
    modelWorking: ai ? ai.status === 'ok' || ai.status === 'attention' : null,
    customGroups: groupsQuery.data ? groupsQuery.data.groups.filter((g) => !g.is_default).length : null,
    othersInTeam: teamQuery.data ? Math.max(0, members.length - 1) : null,
  }
  const showChecklist = isAdmin && setupIncomplete(facts)
  const usage = usageQuery.data
  const hasUsage = (usage?.data.length ?? 0) > 0 || (usage?.total_tokens ?? 0) > 0

  return (
    <PageShell
      title="Dashboard"
      subtitle={`${orgName} · last 30 days${userQuery.data?.full_name ? ` · signed in as ${userQuery.data.full_name}` : ''}`}
      testId="dashboard"
    >
      {(usageQuery.isError || teamQuery.isError) && (
        <Banner title="Some data could not be loaded">Parts of this page may be incomplete. Try refreshing.</Banner>
      )}

      {showChecklist && (
        <DetailSection title={`Set up ${orgName}`}>
          <SetupChecklist
            steps={setupSteps(facts)}
            extra={
              <li className="checklist-row">
                <span className="checklist-mark" aria-hidden="true" />
                <span className="checklist-text">
                  <a className="checklist-title" style={{ textDecoration: 'none' }} href={`${DOCS_URL}/installing-igni`} target="_blank" rel="noreferrer">
                    Install the desktop app
                  </a>
                  <span className="checklist-hint">Each person installs it on their own computer.</span>
                </span>
                <Icon name="external" className="faint" />
              </li>
            }
          />
        </DetailSection>
      )}

      <div className="tiles">
        <Link className="tile" to="/team">
          <span className="tile-label">People</span>
          <span className="tile-value">
            {teamQuery.data ? `${active} active${invited ? ` · ${invited} invited` : ''}` : '—'}
          </span>
        </Link>
        <Link className="tile" to="/models">
          <span className="tile-label">Model</span>
          <span className="tile-value">
            {ai ? (
              <StatusDot status={ai.status}>
                {ai.models[0] ? `${ai.models[0]} · ${ai.word}` : ai.word}
              </StatusDot>
            ) : inferenceHidden ? (
              <span className="muted small">Managed by your admin</span>
            ) : (
              '—'
            )}
          </span>
        </Link>
      </div>

      {hasUsage && usage && (
        <DetailSection
          title="Usage"
          actions={
            isAdmin ? (
              <div className="segmented" role="group" aria-label="Whose usage">
                <button type="button" aria-pressed={scope === 'personal'} onClick={() => setScope('personal')}>
                  You
                </button>
                <button type="button" aria-pressed={scope === 'team'} onClick={() => setScope('team')}>
                  Team
                </button>
              </div>
            ) : undefined
          }
        >
          <p className="small muted" style={{ margin: 0 }}>
            <strong className="usage-total">{formatTokens(usage.total_tokens)}</strong> tokens (≈ words the model read
            and wrote) · {formatTokens(usage.total_input_tokens)} read, {formatTokens(usage.total_output_tokens)} written ·{' '}
            <strong>{usage.total_requests}</strong> requests to the model
          </p>
          {usage.data.length > 0 && (
            <AreaChart
              data={usage.data}
              height={260}
              dataKey="total_tokens"
              series={[
                { label: 'Read', color: 'var(--accent-blue)', data: usage.data.map((d) => ({ ...d, total_tokens: d.input_tokens })) },
                { label: 'Written', color: 'var(--success)', data: usage.data.map((d) => ({ ...d, total_tokens: d.output_tokens })) },
                { label: 'Total', color: 'var(--fg-muted)', data: usage.data, tooltipOnly: true },
              ]}
            />
          )}
        </DetailSection>
      )}
    </PageShell>
  )
}
