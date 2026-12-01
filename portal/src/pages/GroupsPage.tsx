/**
 * Groups: what each set of people gets. Default is shown apart as the
 * template it is; the others are cards. Each person is in exactly one
 * group, and anyone in none is in Default (see docs/PORTAL_REDESIGN.md).
 */

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { CopyGroupDialog } from '../components/group/CopyGroupDialog'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { GROUPS_PAGE_SIZE, useGroups } from '../hooks/useGroups'
import type { OrgGroupDetail, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { CardGrid, EntityCard } from '../ui/EntityCard'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusDot } from '../ui/StatusDot'
import { countOf } from '../utils/plural'

function toolsLine(group: OrgGroupDetail) {
  if (group.entry_count === 0) return <StatusDot status="attention">Nothing yet: members get no tools</StatusDot>
  return `${countOf(group.entry_count, 'tool & agent', 'tools & agents')} · ${countOf(group.member_count, 'person', 'people')}`
}

export function GroupsPage() {
  useDocumentTitle('Groups')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [page, setPage] = useState(0)
  const [copying, setCopying] = useState<OrgGroupDetail | null>(null)
  const copyRef = useRef<HTMLButtonElement>(null)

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

  return (
    <PageShell
      title="Groups"
      subtitle="A group decides which agents, tools and connections its members can use."
      actions={
        isAdmin && (
          <Link className="button button--primary button--md" to="/groups/new">
            <Icon name="plus" />
            New group
          </Link>
        )
      }
    >
      {groupsQuery.isError && <Banner title="Could not load groups">Try refreshing the page.</Banner>}
      {(meQuery.isLoading || groupsQuery.isPending) && <PageLoading />}

      {defaultGroup && (
        <EntityCard
          to={`/groups/${defaultGroup.id}`}
          linkLabel={defaultGroup.name}
          glyph={<Icon name="stack" />}
          name={
            <>
              {defaultGroup.name} <span className="faint small">· built in</span>
            </>
          }
          description="What igni ships. It can't be edited; copy it to make your own."
          meta={toolsLine(defaultGroup)}
        />
      )}
      {defaultGroup && isAdmin && (
        <div style={{ marginTop: 'calc(-1 * var(--space-5))' }}>
          <Button
            ref={copyRef}
            size="sm"
            variant="ghost"
            icon={<Icon name="copy" />}
            onClick={() => setCopying(defaultGroup)}
          >
            Copy Default to make your own
          </Button>
        </div>
      )}

      {others.length > 0 && (
        <CardGrid label="Groups">
          {others.map((group) => (
            <div role="listitem" key={group.id}>
              <EntityCard
                to={`/groups/${group.id}`}
                linkLabel={group.name}
                glyph={group.name.charAt(0).toUpperCase()}
                name={group.name}
                description={group.description ?? undefined}
                meta={toolsLine(group)}
                side={group.default_model ? <span className="hero-chip">{group.default_model}</span> : undefined}
              />
            </div>
          ))}
        </CardGrid>
      )}

      {groupsQuery.data && others.length === 0 && (
        <PageEmpty
          title="No groups of your own yet"
          hint={
            isAdmin
              ? 'Everyone gets Default until you make a group. Copy Default, or start a new one, to give some people different tools.'
              : 'Everyone gets Default. An admin can make groups that give some people different tools.'
          }
        />
      )}

      {totalPages > 1 && (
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

      {groupsQuery.data && (
      <p className="help-line">
        Each person is in one group. Anyone not placed in a group gets Default, and removing someone from a group, or
        deleting it, moves them back to Default.
      </p>
      )}

      {copying && (
        <CopyGroupDialog
          group={copying}
          returnFocusRef={copyRef}
          onClose={() => setCopying(null)}
          onCopied={(copy) => {
            setCopying(null)
            queryClient.invalidateQueries({ queryKey: ['groups'] })
            navigate(`/groups/${copy.id}`)
          }}
        />
      )}
    </PageShell>
  )
}
