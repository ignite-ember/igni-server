import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { useVmProfiles } from '../../hooks/useVmProfiles'
import { KIND_BY_ID, KIND_ORDER } from '../../lib/entryKinds'
import type { OrgGroupDetail, OrgGroupEntryList } from '../../types'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { Chip } from '../../ui/Chip'
import { DetailSection } from '../../ui/DetailSection'
import { countOf } from '../../utils/plural'
import { appsIn, groupProfileReaches, profileLabel } from '../profiles/assignments'
import { CloudProfileSetting } from '../profiles/CloudProfileSetting'
import { GroupApprovals } from './GroupApprovals'
import { GroupMode } from './GroupMode'
import { GroupModel } from './GroupModel'
import { GroupUnchecked, UNCHECKED_REMOVES } from './GroupUnchecked'
import { RUNS_ON } from './runsOn'

/** What the group's cloud workspace profile is for: its people's workspaces while igni may run in the cloud, and its apps'. */
function profileHint(onComputersOnly: boolean, appCount: number): string {
  const apps = appCount === 1 ? 'the app in this group' : `the ${appCount} apps in this group`
  if (onComputersOnly) {
    const what =
      appCount === 1
        ? 'how big its cloud workspace is and whether it reaches the internet'
        : 'how big their cloud workspaces are and whether they reach the internet'
    return `What ${apps} ${appCount === 1 ? 'gets' : 'get'}: ${what}. Its people run igni only on their computers, so they get none.`
  }
  const size = "How big each person's cloud workspace is and whether it reaches the internet."
  if (appCount === 0) return size
  return `${size} ${apps.charAt(0).toUpperCase()}${apps.slice(1)} ${appCount === 1 ? 'gets' : 'get'} it too.`
}

/**
 * The group itself, laid out like the app's detail pages: what it gives
 * at a glance, then one section per setting, each saving as it changes.
 */
export function GeneralTab({
  group,
  isAdmin,
  tabHref,
  onAddTools,
}: {
  group: OrgGroupDetail
  isAdmin: boolean
  /** The address of another tab of this page. */
  tabHref: (tab: 'members' | 'entries') => string
  onAddTools: () => void
}) {
  const entriesQuery = useQuery({
    queryKey: ['group-entries', group.id],
    queryFn: () => client.get<OrgGroupEntryList>(`/portal/groups/${group.id}/entries`).then((r) => r.data),
  })
  const entries = entriesQuery.data?.entries ?? []
  // The Default group is what igni ships: read-only, except where igni runs.
  const canEdit = isAdmin && !group.is_default
  // Profiles are an admin's to read. Like where igni runs, the profile can be changed on the Default group too.
  const profiles = useVmProfiles(group.org_id, isAdmin)
  const overview = profiles.data
  const appCount = appsIn(group.id, overview).length
  const showProfile = isAdmin && groupProfileReaches(group.mode, appCount)
  const profileId = overview?.groups.find((g) => g.id === group.id)?.vm_profile_id ?? null

  const kinds = KIND_ORDER.map((kind) => ({ kind, count: entries.filter((e) => e.kind === kind).length })).filter(
    (k) => k.count > 0,
  )

  return (
    <>
      {group.is_default && (
        <Callout>
          This is what igni ships. Its tools and agents are read-only; copy it to make a group you can change. Where
          igni runs and its cloud workspace profile can still be changed here.
        </Callout>
      )}

      {group.entry_count === 0 && !group.is_default && (
        <Callout
          tone="attention"
          action={
            canEdit ? (
              <Button size="sm" onClick={onAddTools}>
                Add tools
              </Button>
            ) : undefined
          }
        >
          Members of {group.name} have no tools yet.
        </Callout>
      )}

      <DetailSection title="At a glance">
        <dl className="facts">
          <dt>People</dt>
          <dd>
            <Link className="text-link" to={tabHref('members')}>
              {countOf(group.member_count, 'person', 'people')}
            </Link>
          </dd>
          <dt>Tools & agents</dt>
          <dd>
            <Link className="text-link" to={tabHref('entries')}>
              {countOf(group.entry_count, 'tool & agent', 'tools & agents')}
            </Link>
            {kinds.length > 0 && (
              <span className="chip-row" style={{ marginTop: 'var(--space-2)' }} aria-label="By kind">
                {kinds.map(({ kind, count }) => {
                  const spec = KIND_BY_ID[kind]
                  return (
                    <Chip key={kind}>{countOf(count, spec?.singular ?? kind, `${spec?.singular ?? kind}s`)}</Chip>
                  )
                })}
              </span>
            )}
          </dd>
          <dt>Model</dt>
          <dd>{group.default_model ?? 'Server default'}</dd>
          <dt>Runs on</dt>
          <dd>{RUNS_ON[group.mode ?? 'local_and_cloud']}</dd>
          {showProfile && overview && (
            <>
              <dt>Cloud workspace</dt>
              <dd>
                <Link className="text-link" to={`/cloud-workspaces/profiles/${profileId ?? overview.default_profile_id}`}>
                  {profileLabel(overview, profileId)}
                </Link>
              </dd>
            </>
          )}
        </dl>
      </DetailSection>

      <DetailSection title="Model">
        <GroupModel groupId={group.id} current={group.default_model} isAdmin={canEdit} />
      </DetailSection>

      <DetailSection
        title="Where igni runs"
        description="On people's computers, in their own igni in the cloud, or either as each person chooses in the desktop app. The desktop app follows this, and the server enforces it."
      >
        <GroupMode
          groupId={group.id}
          groupName={group.name}
          memberCount={group.member_count}
          cloudCount={group.cloud_member_count ?? undefined}
          current={group.mode}
          isAdmin={isAdmin}
        />
      </DetailSection>

      <DetailSection
        title="Unchecked mode"
        description={`Lets people switch igni into a mode with no checks. ${UNCHECKED_REMOVES} Off unless you turn it on; igni refuses the mode without it.`}
      >
        <GroupUnchecked groupId={group.id} current={group.allow_unchecked} isAdmin={isAdmin} />
      </DetailSection>

      {isAdmin && (
        <DetailSection
          title="Approvals"
          description="How serious each request an agent makes to act is, where it is recorded, who decides it, and from which tier the decision is signed on a phone. Each person's igni gets these at its next check."
        >
          <GroupApprovals groupId={group.id} />
        </DetailSection>
      )}

      {showProfile && (
        <DetailSection title="Cloud workspace">
          <CloudProfileSetting
            orgId={group.org_id}
            kind="group"
            id={group.id}
            name={group.name}
            hint={profileHint(group.mode === 'local', appCount)}
          />
        </DetailSection>
      )}
    </>
  )
}
