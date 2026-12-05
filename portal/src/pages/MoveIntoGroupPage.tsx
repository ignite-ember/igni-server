/**
 * Groups › a group › Move someone here: everyone active in the organisation,
 * with the group each is in now, to pick from. Each person is in exactly one
 * group, so moving someone here takes them out of theirs; that asks first
 * and names what changes for them, then goes back to the group's People.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { modeShift } from '../components/group/modeShift'
import { MoveConsequence } from '../components/group/MoveConsequence'
import { useGroupPeople } from '../components/group/useGroupPeople'
import { useMoveMember } from '../components/group/useMoveMember'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { GroupMode, OrgGroupDetail, TeamMember } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { TextInput } from '../ui/inputs'
import { Monogram } from '../ui/Monogram'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'

interface Picked {
  member: TeamMember
  name: string
  fromGroup: string | undefined
  fromMode: GroupMode | undefined
}

export function MoveIntoGroupPage() {
  const { id: groupId = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const isAdmin = me.data?.role === 'admin'
  const group = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
  })
  const { members, team, memberships, groups } = useGroupPeople(groupId, { active: true, isAdmin: true })
  const move = useMoveMember()
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState<Picked | null>(null)

  const groupName = group.data?.name ?? 'Group'
  useDocumentTitle(`Move someone to ${groupName}`)
  const peopleTab = `/groups/${groupId}?tab=members`
  const back = () => navigate(peopleTab)
  const shell = (children: React.ReactNode) => (
    <PageShell
      title={group.data ? `Move someone to ${group.data.name}` : 'Move someone here'}
      subtitle="Each person is in exactly one group. Moving someone here takes them out of the group they are in now."
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: groupName, to: peopleTab }, { label: 'Move someone here' }]}
      onEscape={back}
    >
      {children}
    </PageShell>
  )

  if (me.data && !isAdmin) {
    return shell(<PageEmpty icon="lock" title="Organisation admins only" hint="An admin of the organisation moves people between groups." />)
  }
  if (group.isError) return shell(<Banner title="This group may have been deleted.">There is no group with this address in the organisation.</Banner>)
  if (!group.data || !team.data) return shell(<PageLoading label="Loading the people…" />)

  const here = new Set((members.data?.members ?? []).map((m) => m.user_id))
  const currentGroupOf = new Map(
    (memberships.data?.memberships ?? []).filter((x) => x.group_id !== groupId).map((x) => [x.user_id, x.group_name]),
  )
  const modeOfGroup = new Map((groups.data?.groups ?? []).map((g) => [g.id, g.mode]))
  const currentModeOf = new Map((memberships.data?.memberships ?? []).map((x) => [x.user_id, modeOfGroup.get(x.group_id)]))
  const f = filter.trim().toLowerCase()
  const active = team.data.members.filter((m) => m.status === 'active')
  const people = active.filter((m) => !f || (m.full_name?.toLowerCase().includes(f) ?? false) || m.email.toLowerCase().includes(f))

  return shell(
    <>
      <TextInput
        type="search"
        aria-label="Search people"
        placeholder="Filter by name or email"
        value={filter}
        autoFocus
        onChange={(e) => setFilter(e.target.value)}
      />
      <DetailSection title="People" count={active.length}>
        {people.length === 0 && <p className="help-line">No one matches. Try a different search.</p>}
        <ul className="plain-list" aria-label="People">
          {people.map((m) => {
            const name = m.full_name ?? m.email
            const isHere = here.has(m.user_id)
            const where = currentGroupOf.get(m.user_id)
            return (
              <li key={m.user_id} aria-label={name}>
                <SettingRow
                  label={
                    <span className="person-line">
                      <Monogram name={name} size={24} />
                      {name}
                    </span>
                  }
                  hint={[m.full_name ? m.email : null, isHere ? null : where ? `Currently in ${where}` : null].filter(Boolean).join(' · ') || undefined}
                  control={
                    isHere ? (
                      <Chip>Already here</Chip>
                    ) : (
                      <Button
                        size="sm"
                        aria-label={`Move ${name} here`}
                        onClick={() => setPicked({ member: m, name, fromGroup: where, fromMode: currentModeOf.get(m.user_id) })}
                      >
                        Move here
                      </Button>
                    )
                  }
                />
              </li>
            )
          })}
        </ul>
      </DetailSection>

      {picked && (
        <ConfirmDialog
          title={`Move ${picked.name} to ${groupName}?`}
          consequence={
            <MoveConsequence
              text={
                picked.fromGroup
                  ? `${picked.name} leaves ${picked.fromGroup} and gets ${groupName}’s tools and agents instead, right away.`
                  : `${picked.name} leaves the group they are in now and gets ${groupName}’s tools and agents instead, right away.`
              }
              shift={modeShift(picked.name, picked.fromMode, group.data.mode)}
            />
          }
          confirmLabel="Move"
          busy={move.isPending}
          error={move.isError ? refusalOf(move.error, `${picked.name} was not moved. Try again.`) : undefined}
          onCancel={() => {
            move.reset()
            setPicked(null)
          }}
          onConfirm={() =>
            move.mutate(
              { userId: picked.member.user_id, name: picked.name, toGroupId: groupId, toGroupName: groupName },
              { onSuccess: () => navigate(peopleTab) },
            )
          }
        />
      )}
    </>,
  )
}
