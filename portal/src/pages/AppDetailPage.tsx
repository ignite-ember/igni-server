/**
 * One app, in the app's detail layout: its group, if an admin put it in
 * one, and its own extensions (off until switched on here, and nothing to
 * do with any group's — or the group's, read-only, while it is in one), its secrets, its cloud
 * workspace and background access, its key, a legal hold, and discarding
 * it — removed at once, its place under the licence freed, its workspace
 * erased in the background. Settings save as they change; successes are
 * toasts and a refusal is the page's one error banner.
 */

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { AppCloudCredential } from '../components/app/AppCloudCredential'
import { AppExtensions } from '../components/app/AppExtensions'
import { AppGroup } from '../components/app/AppGroup'
import { AppLegalHold } from '../components/app/AppLegalHold'
import { AppVmProfile } from '../components/app/AppVmProfile'
import { DiscardApp } from '../components/app/DiscardApp'
import type { FeedbackVariant } from '../components/app/feedback'
import { ReplaceAppKeys } from '../components/app/ReplaceAppKeys'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { OrgApp } from '../types'
import { Banner } from '../ui/Banner'
import { formatDay } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

export function AppDetailPage() {
  const { appId = '' } = useParams<{ appId: string }>()
  const navigate = useNavigate()
  const toast = useToast()
  const [error, setError] = useState<string | null>(null)
  const onFeedback = useCallback(
    (variant: FeedbackVariant, message: string) => {
      if (variant === 'success') {
        setError(null)
        toast({ title: 'Done', body: message })
      } else setError(message)
    },
    [toast],
  )
  const me = useMe()
  const app = useQuery({
    queryKey: ['app', appId],
    queryFn: () => client.get<OrgApp>(`/portal/apps/${appId}`).then((r) => r.data),
  })
  useDocumentTitle(app.data?.name ?? 'App')
  const orgId = me.data?.org_id ?? ''
  const crumbs = [{ label: 'Apps', to: '/apps' }, { label: app.data?.name ?? 'App' }]

  if (app.isError) {
    return (
      <PageShell title="App not found" crumbs={crumbs} onEscape={() => navigate('/apps')}>
        <PageEmpty icon="grid" title="App not found" hint="It may have been removed, or it belongs to another organisation." />
      </PageShell>
    )
  }
  if (!app.data) return <PageLoading label="Loading the app…" />
  const a = app.data

  return (
    <PageShell
      title={a.name}
      crumbs={crumbs}
      onEscape={() => navigate('/apps')}
      subtitle={`Owned by ${a.owner_email ?? 'nobody'} · registered ${formatDay(a.created_at)}`}
    >
      {error && (
        <Banner title="Not changed" onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}
      <DetailSection title="Group">
        <AppGroup app={a} onFeedback={onFeedback} />
      </DetailSection>
      <AppExtensions appId={appId} group={a.group_id ? { id: a.group_id, name: a.group_name ?? a.group_id } : null} onFeedback={onFeedback} />
      <SecretsSection path={`/portal/apps/${appId}/secrets`} whose="this app's" />
      <DetailSection title="Cloud">
        <AppVmProfile app={a} orgId={orgId} onFeedback={onFeedback} />
        <AppCloudCredential appId={appId} appName={a.name} onFeedback={onFeedback} />
      </DetailSection>
      <DetailSection title="Identity">
        <dl className="facts">
          <dt>Client ID</dt>
          <dd className="mono">{a.client_id}</dd>
          <dt>Key thumbprint</dt>
          <dd className="mono">{a.thumbprint}</dd>
        </dl>
        <ReplaceAppKeys appId={appId} appName={a.name} onFeedback={onFeedback} />
      </DetailSection>
      <AppLegalHold appId={appId} appName={a.name} orgId={orgId} onFeedback={onFeedback} />
      <DiscardApp app={a} orgId={orgId} onFeedback={onFeedback} />
    </PageShell>
  )
}
