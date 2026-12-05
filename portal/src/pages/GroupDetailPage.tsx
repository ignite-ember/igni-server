/**
 * One group's own page, laid out like the app's detail pages: the name and
 * what it is for in the header, the tabs with their counts beside the title
 * (kept in `?tab=`), and each tab's sections or cards below.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { CopyGroupDialog } from '../components/group/CopyGroupDialog'
import { EntriesTab } from '../components/group/EntriesTab'
import { ExtensionsTab } from '../components/group/ExtensionsTab'
import { GeneralTab } from '../components/group/GeneralTab'
import { MembersTab } from '../components/group/MembersTab'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { modeShift } from '../components/group/modeShift'
import { MoveConsequence } from '../components/group/MoveConsequence'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { OrgGroupDetail, OrgGroupList } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import { Menu, type MenuEntry } from '../ui/Menu'
import { PageLoading, PageShell } from '../ui/PageShell'
import { Tabs } from '../ui/Tabs'
import { countOf } from '../utils/plural'

const TABS = ['settings', 'members', 'entries', 'extensions', 'secrets'] as const

type Tab = (typeof TABS)[number]

/** The tab a `?tab=` value names, or General when it names none of them. */
function tabOf(param: string | null): Tab {
  return TABS.find((tab) => tab === param) ?? 'settings'
}

export function GroupDetailPage() {
  const { id: groupId } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const meQuery = useMe()

  const groupQuery = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
  })
  const group = groupQuery.data
  useDocumentTitle(group?.name ?? 'Group')
  const isAdmin = meQuery.data?.role === 'admin'

  const [searchParams, setSearchParams] = useSearchParams()
  const askedTab = tabOf(searchParams.get('tab'))
  // Secrets are an admin's tab; anyone else asking for it gets General.
  const activeTab = askedTab === 'secrets' && !isAdmin ? 'settings' : askedTab
  /** The address of a tab: General is the bare page. */
  const tabHref = (tab: Tab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'settings') next.delete('tab')
    else next.set('tab', tab)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }
  const setActiveTab = (tab: Tab) => setSearchParams(new URLSearchParams(tabHref(tab).slice(1)), { replace: true })

  const [copying, setCopying] = useState(false)
  const [deleting, setDeleting] = useState(false)
  // Where the people of a deleted group go: the Default group, whose mode the confirmation names.
  const groupsQuery = useQuery({
    queryKey: ['groups'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
    enabled: deleting,
  })
  const defaultMode = groupsQuery.data?.groups.find((g) => g.is_default)?.mode
  const menuRef = useRef<HTMLButtonElement>(null)

  const deleteMutation = useMutation({
    mutationFn: (id: string) => client.delete(`/portal/groups/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['groups'] })
      navigate('/groups')
    },
  })

  if (groupQuery.isLoading) {
    return (
      <PageShell title="Group" crumbs={[{ label: 'Groups', to: '/groups' }]}>
        <PageLoading />
      </PageShell>
    )
  }

  if (groupQuery.isError || !group) {
    return (
      <PageShell title="Group not found" crumbs={[{ label: 'Groups', to: '/groups' }]}>
        <Banner title="This group may have been deleted." />
        <div>
          <Button onClick={() => navigate('/groups')}>Back to groups</Button>
        </div>
      </PageShell>
    )
  }

  const canEdit = isAdmin && !group.is_default
  const menu: MenuEntry[] = [
    { label: 'Copy group', icon: 'copy', onSelect: () => setCopying(true) },
    ...(group.is_default ? [] : [{ label: 'Delete group', icon: 'trash', danger: true, onSelect: () => setDeleting(true) } as MenuEntry]),
  ]

  // At most one primary, and it belongs to the tab: who to bring in, or what to add.
  const primary =
    activeTab === 'members' && isAdmin ? (
      <Link className="button button--primary button--md" to={`/groups/${group.id}/people/add`}>
        <Icon name="person" />
        Move someone here
      </Link>
    ) : activeTab === 'entries' && canEdit ? (
      <Link className="button button--primary button--md" to={`/groups/${group.id}/entries/new`}>
        <Icon name="plus" />
        New entry
      </Link>
    ) : null

  return (
    <PageShell
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: group.name }]}
      onEscape={() => navigate('/groups')}
      title={group.name}
      tabs={
        <Tabs
          label="Group sections"
          current={activeTab}
          items={[
            { id: 'settings', label: 'General', to: tabHref('settings') },
            { id: 'members', label: 'People', to: tabHref('members'), count: group.member_count },
            { id: 'entries', label: 'Configuration', to: tabHref('entries'), count: group.entry_count },
            { id: 'extensions', label: 'Extensions', to: tabHref('extensions') },
            ...(isAdmin ? [{ id: 'secrets' as const, label: 'Secrets', to: tabHref('secrets') }] : []),
          ]}
        />
      }
      subtitle={
        group.is_default ? (
          'Built in. Copy it to make a group you can change.'
        ) : (
          group.description || <span className="faint">No description (only admins see it)</span>
        )
      }
      tools={
        isAdmin &&
        !group.is_default && (
          <Link className="button button--icon button--md" to={`/groups/${group.id}/edit`} aria-label="Edit name and description" title="Edit name and description">
            <Icon name="pencil" />
          </Link>
        )
      }
      actions={
        isAdmin && (
          <>
            {primary}
            <Menu
              label={`Actions for ${group.name}`}
              items={menu}
              triggerRef={menuRef}
              trigger={(props) => <Button {...props} variant="icon" label={`Actions for ${group.name}`} icon={<Icon name="more" />} />}
            />
          </>
        )
      }
    >
      {activeTab === 'settings' && (
        <GeneralTab group={group} isAdmin={isAdmin} tabHref={tabHref} onAddTools={() => setActiveTab('entries')} />
      )}
      {activeTab === 'members' && <MembersTab group={group} isAdmin={isAdmin} />}
      {activeTab === 'entries' && <EntriesTab group={group} isAdmin={isAdmin} />}
      {activeTab === 'extensions' && <ExtensionsTab groupId={group.id} isAdmin={isAdmin} />}
      {activeTab === 'secrets' && <SecretsSection path={`/portal/groups/${group.id}/secrets`} whose="this group's" />}

      {copying && (
        <CopyGroupDialog
          group={group}
          returnFocusRef={menuRef}
          onClose={() => setCopying(false)}
          onCopied={(copy) => {
            setCopying(false)
            queryClient.invalidateQueries({ queryKey: ['groups'] })
            navigate(`/groups/${copy.id}`)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete ${group.name}?`}
          consequence={
            <MoveConsequence
              text={`Its tools and agents go with it, and its ${countOf(group.member_count, 'person', 'people')} move back to Default and get what igni ships, right away. This can't be undone.`}
              shift={
                group.member_count === 0 || !groupsQuery.data
                  ? ''
                  : modeShift(`Its ${countOf(group.member_count, 'person', 'people')}`, group.mode, defaultMode, group.member_count === 1 ? 'goes' : 'go')
              }
            />
          }
          confirmLabel="Delete group"
          danger
          busy={deleteMutation.isPending}
          error={deleteMutation.isError ? refusalOf(deleteMutation.error, 'The group was not deleted. Try again.') : undefined}
          onCancel={() => setDeleting(false)}
          onConfirm={() => deleteMutation.mutate(group.id)}
        />
      )}
    </PageShell>
  )
}
