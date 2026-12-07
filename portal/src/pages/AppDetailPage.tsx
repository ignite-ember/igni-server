/**
 * One app's own page, laid out like a group's: the name and who owns it in
 * the header, the tabs beside the title (kept in `?tab=`), and each tab's
 * sections below — General (at a glance, its group, a legal hold), Cloud
 * (its workspace profile, how many may run at once, and background access), Extensions (its own
 * switches, or its group's read-only while it is in one), Identity (its
 * client ID and key) and, for admins, Secrets. Discarding it is in the
 * actions menu. Settings save as they change; successes are toasts and a
 * refusal is the page's one error banner.
 */

import { useCallback, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { AppCloudCredential } from '../components/app/AppCloudCredential'
import { AppExtensions } from '../components/app/AppExtensions'
import { AppGeneralTab } from '../components/app/AppGeneralTab'
import { groupOf } from '../components/app/appSetup'
import { AppVmProfile } from '../components/app/AppVmProfile'
import { AppRunningAtOnce } from '../components/capacity/AppRunningAtOnce'
import { DiscardAppDialog } from '../components/app/DiscardAppDialog'
import type { FeedbackVariant } from '../components/app/feedback'
import { ReplaceAppKeys } from '../components/app/ReplaceAppKeys'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { OrgApp } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { formatDay } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { Menu } from '../ui/Menu'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { Tabs } from '../ui/Tabs'
import { useToast } from '../ui/useToast'

const TABS = ['general', 'cloud', 'extensions', 'identity', 'secrets'] as const

type Tab = (typeof TABS)[number]

/** The tab a `?tab=` value names, or General when it names none of them. */
function tabOf(param: string | null): Tab {
  return TABS.find((tab) => tab === param) ?? 'general'
}

export function AppDetailPage() {
  const { appId = '' } = useParams<{ appId: string }>()
  const navigate = useNavigate()
  const toast = useToast()
  const me = useMe()
  const app = useQuery({
    queryKey: ['app', appId],
    queryFn: () => client.get<OrgApp>(`/portal/apps/${appId}`).then((r) => r.data),
  })
  useDocumentTitle(app.data?.name ?? 'App')
  const orgId = me.data?.org_id ?? ''
  const isAdmin = me.data?.role === 'admin'
  const crumbs = [{ label: 'Apps', to: '/apps' }, { label: app.data?.name ?? 'App' }]

  const [searchParams] = useSearchParams()
  const askedTab = tabOf(searchParams.get('tab'))
  // Secrets are an admin's tab; anyone else asking for it gets General.
  const activeTab = askedTab === 'secrets' && !isAdmin ? 'general' : askedTab
  // A refusal belongs to the tab it happened on: another tab does not carry it.
  const [error, setError] = useState<{ tab: Tab; message: string } | null>(null)
  const onFeedback = useCallback(
    (variant: FeedbackVariant, message: string) => {
      if (variant === 'success') {
        setError(null)
        toast({ title: 'Done', body: message })
      } else setError({ tab: activeTab, message })
    },
    [toast, activeTab],
  )
  /** The address of a tab: General is the bare page. */
  const tabHref = (tab: Tab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'general') next.delete('tab')
    else next.set('tab', tab)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }

  const [discarding, setDiscarding] = useState(false)
  const menuRef = useRef<HTMLButtonElement>(null)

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
      tabs={
        <Tabs
          label="App sections"
          current={activeTab}
          items={[
            { id: 'general', label: 'General', to: tabHref('general') },
            { id: 'cloud', label: 'Cloud', to: tabHref('cloud') },
            { id: 'extensions', label: 'Extensions', to: tabHref('extensions') },
            { id: 'identity', label: 'Identity', to: tabHref('identity') },
            ...(isAdmin ? [{ id: 'secrets' as const, label: 'Secrets', to: tabHref('secrets') }] : []),
          ]}
        />
      }
      actions={
        isAdmin && (
          <Menu
            label={`Actions for ${a.name}`}
            items={[{ label: 'Discard app', icon: 'trash', danger: true, onSelect: () => setDiscarding(true) }]}
            triggerRef={menuRef}
            trigger={(props) => <Button {...props} variant="icon" label={`Actions for ${a.name}`} icon={<Icon name="more" />} />}
          />
        )
      }
    >
      {error?.tab === activeTab && (
        <Banner title="Not changed" onDismiss={() => setError(null)}>
          {error.message}
        </Banner>
      )}
      {activeTab === 'general' && <AppGeneralTab app={a} orgId={orgId} tabHref={tabHref} onFeedback={onFeedback} />}
      {activeTab === 'cloud' && (
        <DetailSection title="Cloud workspace">
          <AppVmProfile app={a} orgId={orgId} onFeedback={onFeedback} />
          <AppRunningAtOnce appId={appId} canEdit={isAdmin || me.data?.is_super_admin === true} />
          <AppCloudCredential appId={appId} appName={a.name} onFeedback={onFeedback} />
        </DetailSection>
      )}
      {activeTab === 'extensions' && <AppExtensions appId={appId} group={groupOf(a)} onFeedback={onFeedback} />}
      {activeTab === 'identity' && (
        <DetailSection title="Identity">
          <dl className="facts">
            <dt>Client ID</dt>
            <dd className="mono">{a.client_id}</dd>
            <dt>Key thumbprint</dt>
            <dd className="mono">{a.thumbprint}</dd>
          </dl>
          <ReplaceAppKeys appId={appId} appName={a.name} onFeedback={onFeedback} />
        </DetailSection>
      )}
      {activeTab === 'secrets' && <SecretsSection path={`/portal/apps/${appId}/secrets`} pagesAt={`/apps/${appId}/secrets`} whose="this app's" />}

      {discarding && (
        <DiscardAppDialog app={a} orgId={orgId} returnFocusRef={menuRef} onClose={() => setDiscarding(false)} onFeedback={onFeedback} />
      )}
    </PageShell>
  )
}
