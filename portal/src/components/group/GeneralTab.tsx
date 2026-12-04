import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { KIND_BY_ID, KIND_ORDER } from '../../lib/entryKinds'
import type { OrgGroupDetail, OrgGroupEntryList } from '../../types'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { Chip } from '../../ui/Chip'
import { DetailSection } from '../../ui/DetailSection'
import { countOf } from '../../utils/plural'
import { SecretsSection } from '../secrets/SecretsSection'
import { GroupMode } from './GroupMode'
import { GroupModel } from './GroupModel'
import { RUNS_ON } from './runsOn'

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

  const kinds = KIND_ORDER.map((kind) => ({ kind, count: entries.filter((e) => e.kind === kind).length })).filter(
    (k) => k.count > 0,
  )

  return (
    <>
      {group.is_default && (
        <Callout>
          This is what igni ships. Its tools and agents are read-only; copy it to make a group you can change. Where
          igni runs can still be changed here.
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

      {isAdmin && <SecretsSection path={`/portal/groups/${group.id}/secrets`} whose="this group's" />}
    </>
  )
}
