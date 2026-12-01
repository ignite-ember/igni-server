import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { CopyGroupDialog } from '../components/group/CopyGroupDialog'
import { EntriesTab } from '../components/group/EntriesTab'
import { ExtensionsTab } from '../components/group/ExtensionsTab'
import { invalidateMembership } from '../components/group/membership'
import { MembersTab } from '../components/group/MembersTab'
import { SettingsTab } from '../components/group/SettingsTab'
import { useFeedbackBanner } from '../components/group/useFeedbackBanner'
import { useMe } from '../hooks/useMe'
import type { OrgGroupDetail } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import { Menu, type MenuEntry } from '../ui/Menu'
import { PageLoading, PageShell } from '../ui/PageShell'
import { Tabs } from '../ui/Tabs'
import { countOf } from '../utils/plural'
import './cards.css'
import './GroupDetailPage.css'

const TABS = ['settings', 'members', 'entries', 'extensions'] as const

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

  const isAdmin = meQuery.data?.role === 'admin'
  const group = groupQuery.data

  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = tabOf(searchParams.get('tab'))
  /** The address of a tab: General is the bare page. */
  const tabHref = (tab: Tab) => {
    const next = new URLSearchParams(searchParams)
    if (tab === 'settings') next.delete('tab')
    else next.set('tab', tab)
    const query = next.toString()
    return query ? `?${query}` : '?'
  }
  const setActiveTab = (tab: Tab) => setSearchParams(new URLSearchParams(tabHref(tab).slice(1)), { replace: true })
  const feedback = useFeedbackBanner()
  const showFeedback = feedback.show

  const moveMemberMutation = useMutation({
    mutationFn: ({ userId, toGroupId }: { userId: string; toGroupId: string }) =>
      client.post(`/portal/groups/${toGroupId}/members`, { user_id: userId }),
    onSuccess: (_data, { toGroupId }) => {
      invalidateMembership(queryClient)
      showFeedback('success', toGroupId === groupId ? 'Member moved to this group' : 'Member moved out of this group')
    },
    onError: (err: unknown) => showFeedback('critical', refusalOf(err, 'Failed to move member')),
  })

  const [copying, setCopying] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const copyButtonRef = useRef<HTMLButtonElement>(null)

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

  const menu: MenuEntry[] = [
    { label: 'Copy group', icon: 'copy', onSelect: () => setCopying(true) },
    ...(group.is_default
      ? []
      : [{ label: 'Delete group', icon: 'trash', danger: true, onSelect: () => setDeleting(true) } as MenuEntry]),
  ]

  return (
    <PageShell
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: group.name }]}
      onEscape={() => navigate('/groups')}
      title={group.name}
      subtitle={
        group.is_default ? (
          'Built in. Copy it to make a group you can change.'
        ) : (
          <>
            {group.description || <span className="faint">No description (only admins see it)</span>}
            {isAdmin && (
              <>
                {' '}
                <Link className="text-link" to={`/groups/${group.id}/edit`} aria-label="Edit name and description">
                  Edit
                </Link>
              </>
            )}
          </>
        )
      }
      actions={
        isAdmin && (
          <Menu
            label={`Actions for ${group.name}`}
            items={menu}
            triggerRef={copyButtonRef}
            trigger={(props) => <Button {...props} variant="icon" label={`Actions for ${group.name}`} icon={<Icon name="more" />} />}
          />
        )
      }
      below={
        <Tabs
          label="Group sections"
          current={activeTab}
          items={[
            { id: 'settings', label: 'General', to: tabHref('settings') },
            { id: 'members', label: 'People', to: tabHref('members'), count: group.member_count > 0 ? group.member_count : undefined },
            { id: 'entries', label: 'Configuration', to: tabHref('entries'), count: group.entry_count > 0 ? group.entry_count : undefined },
            { id: 'extensions', label: 'Extensions', to: tabHref('extensions') },
          ]}
        />
      }
    >
      {copying && (
        <CopyGroupDialog
          group={group}
          returnFocusRef={copyButtonRef}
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
          consequence={`Its tools and agents go with it, and its ${countOf(group.member_count, 'person', 'people')} move back to Default. This can't be undone.`}
          confirmLabel="Delete group"
          danger
          busy={deleteMutation.isPending}
          error={deleteMutation.isError ? refusalOf(deleteMutation.error, 'The group was not deleted. Try again.') : undefined}
          onCancel={() => setDeleting(false)}
          onConfirm={() => deleteMutation.mutate(group.id)}
        />
      )}

      {feedback.banner &&
        (feedback.banner.variant === 'critical' ? (
          <Banner title={feedback.banner.message} onDismiss={feedback.dismiss} />
        ) : (
          <p className="saved-tick" role="status">
            <Icon name="check" size={12} /> {feedback.banner.message}
          </p>
        ))}

      {activeTab === 'settings' && (
        <p className="small muted" style={{ margin: 0 }}>
          <a className="text-link" href={tabHref('members')} onClick={(e) => { e.preventDefault(); setActiveTab('members') }}>
            {countOf(group.member_count, 'person', 'people')}
          </a>
          {' · '}
          <a className="text-link" href={tabHref('entries')} onClick={(e) => { e.preventDefault(); setActiveTab('entries') }}>
            {countOf(group.entry_count, 'tool & agent', 'tools & agents')}
          </a>
          {' · '}Model: {group.default_model ?? 'the server default'}
        </p>
      )}

      {activeTab === 'settings' && group.entry_count === 0 && !group.is_default && (
        <Callout
          tone="attention"
          action={isAdmin ? <Button size="sm" onClick={() => setActiveTab('entries')}>Add tools</Button> : undefined}
        >
          Members of {group.name} have no tools yet.
        </Callout>
      )}

      <MembersTab
        groupId={group.id}
        isAdmin={isAdmin}
        isDefault={group.is_default}
        onMoveMember={(userId, toGroupId) => moveMemberMutation.mutate({ userId, toGroupId })}
        movePending={moveMemberMutation.isPending}
        active={activeTab === 'members'}
      />
      <EntriesTab groupId={group.id} isAdmin={isAdmin} active={activeTab === 'entries'} isDefault={group.is_default} />
      <ExtensionsTab groupId={group.id} isAdmin={isAdmin} active={activeTab === 'extensions'} onFeedback={showFeedback} />
      <SettingsTab group={group} isAdmin={isAdmin} active={activeTab === 'settings'} onFeedback={showFeedback} />
    </PageShell>
  )
}
