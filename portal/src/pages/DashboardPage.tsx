/**
 * Home: what needs you, how igni is used, and how the organisation stands,
 * read from what the portal already has, in a few header tabs kept in
 * `?tab=`. An admin sees the organisation; a super admin also sees the
 * licence and the server; a member sees their own igni. Every section
 * reads on its own, so one failing endpoint costs one card.
 */

import { useState, type ReactNode } from 'react'

import { useOrg } from '../auth/useOrg'
import { ActivitySection } from '../components/home/ActivitySection'
import { groupNamesFrom, namesFrom } from '../components/compliance/auditSentence'
import { type Glance, GlanceTiles } from '../components/home/GlanceTiles'
import {
  connectionNeeds,
  connectionsLine,
  dataRequestNeeds,
  deploymentNeeds,
  groupFor,
  heldUpdateNeeds,
  keyNeeds,
  licenceGlance,
  licenceNeeds,
  type NeedItem,
  passwordNeeds,
  peopleSummary,
  orgExtensionNeeds,
  pendingClientNeeds,
  profileApprovalNeeds,
  profileRequestNeeds,
  sortNeeds,
  spaceUse,
  staleInviteNeeds,
} from '../components/home/homeData'
import {
  type UsageScope,
  useAllGroups,
  useApiKeys,
  useAudit,
  useAwakeTime,
  useClients,
  useCredentials,
  useDeploymentNotices,
  useDeploymentOrgs,
  useErasures,
  useExports,
  useHeldUpdates,
  useInference,
  useLicence,
  useLicenceSeats,
  useMemberships,
  useModelUsage,
  useMyGroup,
  useOrgExtensions,
  useProfileRequests,
  useProfiles,
  useRunCaps,
  useSpaceQuota,
  useTeam,
  useUsage,
  useVmCaps,
} from '../components/home/homeQueries'
import { HOME_TABS, type HomeTab, homeTabsFor, LABELS, tabLink } from '../components/home/homeTabs'
import { CloudTimeSection } from '../components/home/CloudTimeSection'
import { KeysSection } from '../components/home/KeysSection'
import { LicenceSection } from '../components/home/LicenceSection'
import { InstallAppSection, YourGroupSection, YourKeysSection } from '../components/home/MemberSections'
import { ModelsSection } from '../components/home/ModelsSection'
import { NeedsYou } from '../components/home/NeedsYou'
import { PeopleSection } from '../components/home/PeopleSection'
import { ServerStrip } from '../components/home/ServerStrip'
import { SetupChecklist } from '../components/home/SetupChecklist'
import { setupSteps } from '../components/home/setupSteps'
import { UsageSection } from '../components/home/UsageSection'
import { WorkspacesSection } from '../components/home/WorkspacesSection'
import { teamAiStatus } from '../components/inference/teamAiStatus'
import { DOWNLOAD_URL } from '../components/layout/sidebarResources'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useLicenceNotice } from '../hooks/useLicenceNotice'
import { useMe } from '../hooks/useMe'
import type { UserMe } from '../types'
import { HeaderTabs, type HeaderTab } from '../ui/HeaderTabs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusDot } from '../ui/StatusDot'
import { useTabParam } from '../ui/useTabParam'
import { formatTokens } from '../utils/formatTokens'
import { countOf } from '../utils/plural'

import '../components/home/home.css'

/** A read that feeds Needs you: its items once it answers, and its name if it fails. */
interface NeedSource {
  label: string
  isLoading: boolean
  isError: boolean
  items: NeedItem[]
}

function gather(sources: NeedSource[]) {
  return {
    items: sortNeeds(sources.flatMap((s) => s.items)),
    loading: sources.some((s) => s.isLoading),
    unread: sources.filter((s) => s.isError).map((s) => s.label),
  }
}

interface HomeProps {
  me: UserMe
  orgId: string
  isSuper: boolean
  tab: HomeTab
  /** Hands the page its header tabs, with the Overview's count once Needs you knows it. */
  frame: (tabs: HeaderTab<HomeTab>[], body: ReactNode) => ReactNode
}

function AdminHome({ me, orgId, isSuper, tab, frame }: HomeProps) {
  const [now] = useState(() => Date.now())
  const [scope, setScope] = useState<UsageScope>('team')
  const usage = useUsage(scope)
  const models = useModelUsage(scope, tab === 'usage')
  const team = useTeam(true)
  const memberships = useMemberships(true)
  const groups = useAllGroups(true)
  const inference = useInference(true)
  const keys = useApiKeys(true)
  const requests = useProfileRequests(orgId, true)
  const orgExtensions = useOrgExtensions(orgId, true)
  const profiles = useProfiles(orgId, true)
  const spaces = useSpaceQuota(orgId, true)
  const credentials = useCredentials(true)
  const exports = useExports(orgId, true)
  const erasures = useErasures(orgId, true)
  const audit = useAudit(tab === 'overview')
  const notice = useLicenceNotice()
  const clients = useClients(isSuper)
  const held = useHeldUpdates(isSuper)
  const licence = useLicence(isSuper)
  const seats = useLicenceSeats(isSuper && tab === 'licence')
  const awake = useAwakeTime(orgId, tab === 'cloud')
  const notices = useDeploymentNotices(isSuper)
  const orgs = useDeploymentOrgs(isSuper && tab === 'server')
  const vmCaps = useVmCaps(isSuper && tab === 'server')
  const runCaps = useRunCaps(isSuper && tab === 'server')

  const members = team.data?.members
  const superAdminId = isSuper ? me.user_id : undefined

  const needs = gather([
    { label: 'workspace requests', isLoading: requests.isLoading, isError: requests.isError, items: profileRequestNeeds(requests.data ?? []) },
    { label: 'extensions to approve', isLoading: orgExtensions.isLoading, isError: orgExtensions.isError, items: orgExtensionNeeds(orgExtensions.data) },
    { label: 'model connections', isLoading: inference.isLoading, isError: inference.isError, items: inference.data ? connectionNeeds(inference.data, isSuper) : [] },
    {
      label: 'data requests',
      isLoading: exports.isLoading || erasures.isLoading,
      isError: exports.isError || erasures.isError,
      items: dataRequestNeeds(exports.data ?? [], erasures.data?.erasures ?? []),
    },
    {
      label: 'the team',
      isLoading: team.isLoading,
      isError: team.isError,
      items: members ? [...staleInviteNeeds(members, now), ...passwordNeeds(members)] : [],
    },
    { label: 'API keys', isLoading: keys.isLoading, isError: keys.isError, items: keyNeeds(keys.data ?? [], me.user_id, now, true) },
    ...(isSuper
      ? [
          { label: 'extensions', isLoading: clients.isLoading, isError: clients.isError, items: pendingClientNeeds(clients.data ?? []) },
          { label: 'workspace profiles', isLoading: profiles.isLoading, isError: profiles.isError, items: profileApprovalNeeds(profiles.data) },
          { label: 'extension updates', isLoading: held.isLoading, isError: held.isError, items: heldUpdateNeeds(held.data ?? []) },
          { label: 'the licence', isLoading: notice.isLoading, isError: notice.isError, items: notice.data ? licenceNeeds(notice.data) : [] },
          { label: 'server warnings', isLoading: notices.isLoading, isError: notices.isError, items: deploymentNeeds(notices.data?.notices ?? []) },
        ]
      : []),
  ])

  const ai = inference.data ? teamAiStatus(inference.data) : null
  const facts = {
    modelWorking: ai ? ai.status === 'ok' || ai.status === 'attention' : null,
    customGroups: groups.data ? groups.data.groups.filter((g) => !g.is_default).length : null,
    othersInTeam: members ? Math.max(0, members.length - 1) : null,
  }
  const setupKnown = facts.modelWorking !== null && facts.customGroups !== null && facts.othersInTeam !== null
  const overLimit = profiles.data ? profiles.data.profiles.filter((p) => !p.within_caps).length : null

  const tabs = homeTabsFor(true, isSuper).map((t) => ({ value: t, label: LABELS[t], count: t === 'overview' && needs.items.length > 0 ? needs.items.length : undefined }))

  let body: ReactNode
  if (tab === 'usage') {
    body = (
      <UsageSection
        usage={usage.data}
        loading={usage.isLoading}
        error={usage.isError}
        retry={() => void usage.refetch()}
        scope={scope}
        onScope={setScope}
        members={members}
        memberships={memberships.data?.memberships}
        superAdminId={superAdminId}
        now={now}
        models={{ data: models.data, isError: models.isError, retry: () => void models.refetch() }}
      />
    )
  } else if (tab === 'people') {
    body = (
      <div className="home-grid">
        <PeopleSection members={members} loading={team.isLoading} error={team.isError} retry={() => void team.refetch()} superAdminId={superAdminId} now={now} />
        <KeysSection keys={keys.data} members={members} meId={me.user_id} loading={keys.isLoading} error={keys.isError} retry={() => void keys.refetch()} now={now} />
      </div>
    )
  } else if (tab === 'cloud') {
    body = (
      <div className="home-grid">
        <WorkspacesSection profiles={profiles} memberships={memberships.data?.memberships} spaces={spaces} credentials={credentials} />
        <CloudTimeSection awake={awake.data} loading={awake.isLoading} error={awake.isError} retry={() => void awake.refetch()} now={now} />
        <ModelsSection inference={inference.data} loading={inference.isLoading} error={inference.isError} retry={() => void inference.refetch()} canManage={isSuper} />
      </div>
    )
  } else if (tab === 'licence' && isSuper) {
    body = (
      <LicenceSection
        licence={licence.data}
        clients={clients.data}
        loading={licence.isLoading}
        error={licence.isError}
        retry={() => void licence.refetch()}
        seats={{ data: seats.data, isError: seats.isError, retry: () => void seats.refetch() }}
        now={now}
      />
    )
  } else if (tab === 'server' && isSuper) {
    body = <ServerStrip orgs={orgs.data} inference={inference.data} vmCaps={vmCaps.data} runCaps={runCaps.data} notices={notices.data?.notices} overLimit={overLimit} />
  } else {
    const people = members ? peopleSummary(members, now, superAdminId) : null
    const space = spaces.data ? spaceUse(spaces.data) : null
    const glance: Glance[] = [
      {
        label: 'Usage',
        value: usage.data && scope === 'team' ? formatTokens(usage.data.total_tokens) : '—',
        hint: usage.data && scope === 'team' ? `tokens · ${countOf(usage.data.total_requests, 'request')}` : 'tokens, last 30 days',
        to: tabLink('usage'),
      },
      {
        label: 'People',
        value: people ? `${people.activeWeek} of ${people.inTeam}` : '—',
        hint: people ? `used igni this week${people.invited ? ` · ${people.invited} invited` : ''}` : undefined,
        to: tabLink('people'),
      },
      {
        label: 'Cloud workspaces',
        value:
          space && space.allowed !== null
            ? `${space.used} of ${space.allowed}`
            : profiles.data
              ? countOf(profiles.data.profiles.length, 'profile')
              : '—',
        hint: [
          space && space.allowed !== null ? 'app spaces' : null,
          credentials.data ? `${credentials.data.length} with background access` : null,
        ]
          .filter(Boolean)
          .join(' · '),
        to: tabLink('cloud'),
      },
      {
        label: 'Models',
        value: ai ? <StatusDot status={ai.status}>{ai.word}</StatusDot> : '—',
        hint: inference.data ? connectionsLine(inference.data.nodes) : undefined,
        to: tabLink('cloud'),
      },
      ...(isSuper && licence.data
        ? [{ label: 'Licence', ...licenceGlance(licence.data.installed, licence.data.modules), to: tabLink('licence') }]
        : []),
    ]
    body = (
      <>
        <NeedsYou items={needs.items} loading={needs.loading} unread={needs.unread} />
        <GlanceTiles tiles={glance} />
        <ActivitySection events={audit.data?.events} names={namesFrom(members)} groups={groupNamesFrom(groups.data?.groups)} loading={audit.isLoading} error={audit.isError} retry={() => void audit.refetch()} />
        {setupKnown && (
          <SetupChecklist
            title={`Set up ${me.org_display_name ?? 'your organisation'}`}
            items={[
              ...setupSteps(facts),
              { id: 'desktop', title: 'Install the desktop app', hint: 'Each person installs it on their own computer.', icon: 'download', href: DOWNLOAD_URL, action: 'Download', done: null },
            ]}
          />
        )}
      </>
    )
  }
  return frame(tabs, body)
}

function MemberHome({ me, tab, frame }: HomeProps) {
  const [now] = useState(() => Date.now())
  const usage = useUsage('personal')
  const models = useModelUsage('personal', tab === 'usage')
  const myGroup = useMyGroup(true)
  const groups = useAllGroups(true)
  const keys = useApiKeys(true)
  const needs = gather([{ label: 'your API keys', isLoading: keys.isLoading, isError: keys.isError, items: keyNeeds(keys.data ?? [], me.user_id, now, false) }])
  const group = groups.data ? groupFor(groups.data.groups, myGroup.data?.id) : undefined
  const tabs = homeTabsFor(false, false).map((t) => ({ value: t, label: LABELS[t], count: t === 'overview' && needs.items.length > 0 ? needs.items.length : undefined }))

  if (tab === 'usage') {
    return frame(
      tabs,
      <UsageSection
        usage={usage.data}
        loading={usage.isLoading}
        error={usage.isError}
        retry={() => void usage.refetch()}
        scope="personal"
        now={now}
        models={{ data: models.data, isError: models.isError, retry: () => void models.refetch() }}
      />,
    )
  }
  const glance: Glance[] = [
    {
      label: 'Your usage',
      value: usage.data ? formatTokens(usage.data.total_tokens) : '—',
      hint: usage.data ? `tokens · ${countOf(usage.data.total_requests, 'request')}, last 30 days` : undefined,
      to: tabLink('usage'),
    },
  ]
  return frame(
    tabs,
    <>
      <NeedsYou items={needs.items} loading={needs.loading} unread={needs.unread} />
      <GlanceTiles tiles={glance} />
      <div className="home-grid">
        <div className="home-col">
          <YourGroupSection
            group={group}
            fallbackName={myGroup.data?.name}
            loading={myGroup.isLoading || (groups.isLoading && !!myGroup.data)}
            error={myGroup.isError}
            retry={() => void myGroup.refetch()}
          />
        </div>
        <div className="home-col">
          <YourKeysSection keys={keys.data} meId={me.user_id} loading={keys.isLoading} error={keys.isError} retry={() => void keys.refetch()} />
          <InstallAppSection />
        </div>
      </div>
    </>,
  )
}

export function DashboardPage() {
  useDocumentTitle('Home', 'What needs you, how igni is used, and how your organisation stands.')
  const { activeOrg } = useOrg()
  const me = useMe()
  const isSuper = me.data?.is_super_admin === true
  const isAdmin = me.data?.role === 'admin' || isSuper
  // Until the account is known every tab is allowed, so a linked tab is not thrown away while it loads.
  const [tab, setTab] = useTabParam<HomeTab>(me.data ? homeTabsFor(isAdmin, isSuper) : HOME_TABS, 'overview')

  if (!me.data) {
    return (
      <PageShell title="Home" testId="dashboard">
        {me.isError ? <PageEmpty icon="alert" title="Could not load your account" hint="Refresh the page to try again." /> : <PageLoading />}
      </PageShell>
    )
  }

  const orgName = activeOrg?.display_name ?? me.data.org_display_name ?? 'Your organisation'
  const orgId = activeOrg?.id ?? me.data.org_id ?? ''
  const frame = (tabs: HeaderTab<HomeTab>[], body: ReactNode) => (
    <PageShell title="Home" subtitle={`${orgName} · last 30 days`} testId="dashboard" tabs={<HeaderTabs label="Home" value={tab} onChange={setTab} tabs={tabs} />}>
      <div className="home">{body}</div>
    </PageShell>
  )
  const props = { me: me.data, orgId, isSuper, tab, frame }
  return isAdmin ? <AdminHome {...props} /> : <MemberHome {...props} />
}
