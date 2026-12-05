import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { type AddedPerson, ADDED_PEOPLE } from '../components/team/addedPeople'
import type { MemberActionHandlers } from '../components/team/MemberActions'
import { MemberCards } from '../components/team/MemberCards'
import { TEAM_TABS, teamTabs } from '../components/team/teamKinds'
import { RemoveMemberDialog } from '../components/team/RemoveMemberDialog'
import { ResetPasswordDialog } from '../components/team/ResetPasswordDialog'
import { RevokeSessionsDialog } from '../components/team/RevokeSessionsDialog'
import { type IssuedPassword, TemporaryPasswordNotice } from '../components/team/TemporaryPasswordNotice'
import { UnsentInvite } from '../components/team/UnsentInvite'
import { useMemberMutations } from '../components/team/useMemberMutations'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useHandedOff } from '../lib/handoff'
import type { FeedbackVariant } from '../hooks/useTransientFeedback'
import type { InvitedMember, TeamMember, TeamMemberList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { HeaderTabs } from '../ui/HeaderTabs'
import { SearchTool } from '../ui/SearchTool'
import { useTabParam } from '../ui/useTabParam'
import { useToast } from '../ui/useToast'
import './TeamPage.css'

/** The one confirmation dialog that can be open, and whom it is about. */
interface PendingConfirmation {
  action: 'remove' | 'revoke' | 'reset' | 'cancel-invite'
  member: TeamMember
}

export function TeamPage() {
  const navigate = useNavigate()
  useDocumentTitle('Team')
  const toast = useToast()

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
  })
  const teamQuery = useQuery({
    queryKey: ['team-members'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })

  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<PendingConfirmation | null>(null)
  // What Add people just did, shown once: each temporary password, and each invite link no email carried.
  const added = useHandedOff<AddedPerson[]>(ADDED_PEOPLE) ?? []
  const [issued, setIssued] = useState<IssuedPassword[]>(() =>
    added.flatMap((p) => (p.kind === 'created' ? [{ email: p.account.email, password: p.account.temporary_password, reason: 'created' as const }] : [])),
  )
  const [unsent, setUnsent] = useState<InvitedMember[]>(() =>
    added.flatMap((p) => (p.kind === 'invited' && !p.invite.emailed ? [p.invite] : [])),
  )
  const [query, setQuery] = useState('')
  const [tab, setTab] = useTabParam(TEAM_TABS, 'all')
  // Success is a toast; a failure stays on the page until dismissed.
  const report = (variant: FeedbackVariant, message: string) => {
    if (variant === 'success') toast({ title: message })
    else setError(message)
  }
  const mutations = useMemberMutations(report)

  if (meQuery.isLoading || teamQuery.isLoading) {
    return (
      <PageShell title="Team">
        <PageLoading />
      </PageShell>
    )
  }

  const currentUser = meQuery.data
  const isAdmin = currentUser?.role === 'admin'
  const members = teamQuery.data?.members ?? []
  const q = query.trim().toLowerCase()
  const shown = q ? members.filter((m) => `${m.full_name ?? ''} ${m.email}`.toLowerCase().includes(q)) : members
  const closeDialog = () => setPending(null)

  const handlers: MemberActionHandlers = {
    onChangeRole: mutations.changeRole,
    onToggleStatus: mutations.toggleStatus,
    onRevokeSessions: (member) => setPending({ action: 'revoke', member }),
    onResetPassword: (member) => setPending({ action: 'reset', member }),
    onSecrets: (member) => navigate(`/team/${encodeURIComponent(member.user_id)}/secrets`),
    onRemove: (member) => setPending({ action: 'remove', member }),
  }

  return (
    <PageShell
      title="Team"
      subtitle="Everyone in this organisation, their role, and who is still to join."
      tabs={members.length > 0 && <HeaderTabs label="Show" value={tab} onChange={setTab} tabs={teamTabs(members)} />}
      tools={members.length > 0 && <SearchTool value={query} onChange={setQuery} placeholder="Search people" />}
      actions={
        isAdmin && (
          <Link className="button button--primary button--md" to="/team/add">
            <Icon name="plus" />
            Add people
          </Link>
        )
      }
    >
      {teamQuery.isError && <Banner title="Could not load the team">Try refreshing the page.</Banner>}
      {error && (
        <Banner title="That did not work" onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}
      {issued.map((one) => (
        <TemporaryPasswordNotice key={`${one.reason}:${one.email}`} issued={one} onDismiss={() => setIssued((all) => all.filter((i) => i !== one))} />
      ))}
      {unsent.map((invite) => (
        <UnsentInvite key={invite.email} invite={invite} onDismiss={() => setUnsent((all) => all.filter((i) => i !== invite))} />
      ))}

      {members.length > 0 && shown.length === 0 && <PageEmpty icon="search" title="Nobody matches" hint="Try another name or address." />}
      {members.length > 0 ? (
        <MemberCards
          tab={tab}
          members={shown}
          selfId={currentUser?.user_id}
          selfIsSuperAdmin={currentUser?.is_super_admin === true}
          handlers={isAdmin ? handlers : null}
          invites={
            isAdmin
              ? {
                  onResend: (member) =>
                    mutations.resendInvite(member, (invite) => {
                      if (invite.emailed) toast({ title: `Invite sent again to ${invite.email}` })
                      else setUnsent((all) => [invite, ...all.filter((i) => i.email !== invite.email)])
                    }),
                  onCancel: (member) => setPending({ action: 'cancel-invite', member }),
                }
              : null
          }
        />
      ) : (
        <PageEmpty
          icon="person"
          title="No team members yet"
          hint={isAdmin ? 'Add people by email; they get an invite to join.' : 'An admin adds people here.'}
        />
      )}

      {pending?.action === 'cancel-invite' && (
        <ConfirmDialog
          title={`Cancel the invite for ${pending.member.email}?`}
          consequence="The link in their email stops working. You can invite them again later."
          confirmLabel="Cancel invite"
          cancelLabel="Keep it"
          danger
          onCancel={closeDialog}
          onConfirm={() => {
            mutations.remove(pending.member)
            closeDialog()
          }}
        />
      )}

      {pending?.action === 'revoke' && (
        <RevokeSessionsDialog
          member={pending.member}
          onClose={(confirmed) => {
            // Stays open until the request settles; the outcome is reported either way.
            if (confirmed) mutations.revokeSessions(pending.member, closeDialog)
            else closeDialog()
          }}
        />
      )}

      {pending?.action === 'reset' && (
        <ResetPasswordDialog
          member={pending.member}
          onClose={(confirmed) => {
            if (!confirmed) return closeDialog()
            const member = pending.member
            mutations.resetPassword(
              member,
              (password) => setIssued((all) => [{ email: member.email, password, reason: 'reset' }, ...all.filter((i) => i.email !== member.email)]),
              closeDialog,
            )
          }}
        />
      )}

      {pending?.action === 'remove' && (
        <RemoveMemberDialog
          member={pending.member}
          onClose={(confirmed) => {
            closeDialog()
            if (confirmed) mutations.remove(pending.member)
          }}
        />
      )}
    </PageShell>
  )
}
