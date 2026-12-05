/**
 * Groups: what each set of people gets. Default is shown apart as the
 * template it is; the others are cards. Each person is in exactly one
 * group, and anyone in none is in Default (see docs/PORTAL_REDESIGN.md).
 */

import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { GROUPS_PAGE_SIZE, useGroups } from '../hooks/useGroups'
import type { OrgGroupDetail, UserMe, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { CardGrid } from '../ui/CardGrid'
import { HeaderTabs } from '../ui/HeaderTabs'
import { useTabParam } from '../ui/useTabParam'
import { RunQuotaSection } from '../components/limits/RunQuotaSection'
import { appsIn, groupProfileReaches } from '../components/profiles/assignments'
import { ProfileChip } from '../components/profiles/ProfileChip'
import { countOf } from '../utils/plural'

const GROUP_TABS = ['yours', 'builtin', 'limits'] as const

const RUNS_ON: Record<string, string> = {
  local: 'On their computers',
  cloud: 'In the cloud',
  local_and_cloud: 'Computer or cloud',
}

/** A group says what its members get: tools and agents, its model, its cloud workspace profile, where igni runs, and who is in it. */
function GroupCard({
  group,
  description,
  actions,
  profiles,
}: {
  group: OrgGroupDetail
  description?: string
  actions?: ReactNode
  /** The organisation's profiles, for an admin; a group whose profile reaches nobody, its people on their computers and no apps in it, names none. */
  profiles?: VmProfilesOverview
}) {
  const profile =
    profiles && groupProfileReaches(group.mode, appsIn(group.id, profiles).length) ? (
      <ProfileChip overview={profiles} profileId={profiles.groups.find((g) => g.id === group.id)?.vm_profile_id ?? null} />
    ) : null
  return (
    <Card
      name={group.name}
      to={`/groups/${group.id}`}
      tile={<Icon name="stack" />}
      description={description}
      actions={actions}
      chips={
        group.entry_count === 0 ? (
          <>
            <Chip tone="attention">Nothing yet: members get no tools</Chip>
            {profile}
          </>
        ) : (
          <>
            <Chip>{countOf(group.entry_count, 'tool & agent', 'tools & agents')}</Chip>
            {group.default_model && <Chip>{group.default_model}</Chip>}
            {profile}
          </>
        )
      }
      meta={[countOf(group.member_count, 'person', 'people'), RUNS_ON[group.mode ?? 'local_and_cloud']]}
    />
  )
}

export function GroupsPage() {
  useDocumentTitle('Groups')
  const [page, setPage] = useState(0)

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
  })
  const groupsQuery = useGroups(page)

  const isAdmin = meQuery.data?.role === 'admin'
  const rows = groupsQuery.data?.groups ?? []
  const total = groupsQuery.data?.total ?? 0
  const totalPages = Math.ceil(total / GROUPS_PAGE_SIZE)
  const defaultGroup = rows.find((g) => g.is_default)
  const others = rows.filter((g) => !g.is_default)
  // A new organisation lands on Default, with its Copy action; one with groups of its own on those.
  const [tab, setTab] = useTabParam(isAdmin || !meQuery.data ? GROUP_TABS : GROUP_TABS.slice(0, 2), others.length > 0 || !groupsQuery.data ? 'yours' : 'builtin')
  const orgId = meQuery.data?.org_id ?? ''
  const profilesQuery = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: isAdmin && !!orgId,
  })
  const profiles = profilesQuery.data

  return (
    <PageShell
      title="Groups"
      subtitle={
        tab === 'limits'
          ? "What one answer may spend, for everyone in the organisation. Where you set nothing, the server's default applies."
          : 'A group decides which agents, tools and connections its members can use.'
      }
      tabs={
        groupsQuery.data && (
          <HeaderTabs
            label="Show"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'yours', label: 'Your groups', count: others.length },
              { value: 'builtin', label: 'Built in', count: defaultGroup ? 1 : 0 },
              // The organisation's limits on an agent's turn reach every member's sessions in their group's pack.
              ...(isAdmin ? [{ value: 'limits' as const, label: 'Agent limits' }] : []),
            ]}
          />
        )
      }
      actions={
        isAdmin && tab !== 'limits' && (
          <Link className="button button--primary button--md" to="/groups/new">
            <Icon name="plus" />
            New group
          </Link>
        )
      }
    >
      {groupsQuery.isError && <Banner title="Could not load groups">Try refreshing the page.</Banner>}
      {(meQuery.isLoading || groupsQuery.isPending) && <PageLoading />}

      {tab === 'builtin' && defaultGroup && (
        <CardGrid label="Built in">
          <GroupCard
            group={defaultGroup}
            profiles={profiles}
            description="What igni ships. It can't be edited; copy it to make your own."
            actions={
              isAdmin && (
                <Link
                  className="button button--icon button--sm"
                  to={`/groups/${defaultGroup.id}/copy`}
                  aria-label="Copy Default to make your own"
                  title="Copy Default to make your own"
                >
                  <Icon name="copy" />
                </Link>
              )
            }
          />
        </CardGrid>
      )}

      {tab === 'yours' && others.length > 0 && (
        <CardGrid label="Your groups">
          {others.map((group) => (
            <GroupCard key={group.id} group={group} description={group.description ?? undefined} profiles={profiles} />
          ))}
        </CardGrid>
      )}

      {tab === 'yours' && groupsQuery.data && others.length === 0 && (
        <PageEmpty
          icon="stack"
          title="No groups of your own yet"
          hint={
            isAdmin
              ? 'Everyone gets Default until you make a group. Copy Default, or start a new one, to give some people different tools.'
              : 'Everyone gets Default. An admin can make groups that give some people different tools.'
          }
        />
      )}

      {tab === 'limits' && isAdmin && orgId && (
        <RunQuotaSection orgId={orgId} name={meQuery.data?.org_display_name ?? 'Your organisation'} />
      )}

      {tab !== 'limits' && totalPages > 1 && (
        <nav className="pagination" aria-label="Pages">
          <span>
            {page * GROUPS_PAGE_SIZE + 1}–{Math.min(total, (page + 1) * GROUPS_PAGE_SIZE)} of {total}
          </span>
          {page > 0 && (
            <Button size="sm" onClick={() => setPage(page - 1)}>
              Previous
            </Button>
          )}
          {page < totalPages - 1 && (
            <Button size="sm" onClick={() => setPage(page + 1)}>
              Next
            </Button>
          )}
        </nav>
      )}

      {groupsQuery.data && tab !== 'limits' && (
      <p className="help-line">
        Each person is in one group. Anyone not placed in a group gets Default, and removing someone from a group, or
        deleting it, moves them back to Default.
      </p>
      )}
    </PageShell>
  )
}
