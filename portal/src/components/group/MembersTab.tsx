import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import { refusalOf } from '../../api/refusal'
import client from '../../api/client'
import type { OrgGroupDetail, OrgGroupMember } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { Menu } from '../../ui/Menu'
import { PageEmpty } from '../../ui/PageEmpty'
import { PageLoading } from '../../ui/PageShell'
import { RankChip, RankPip } from '../people/Insignia'
import { rankOf, type Rank } from '../people/ranks'
import { invalidateMembership } from './membership'
import { useGroupPeople } from './useGroupPeople'
import { useMoveMember, type Move } from './useMoveMember'

function nameOf(member: Pick<OrgGroupMember, 'full_name' | 'email' | 'user_id'>): string {
  return member.full_name ?? member.email ?? member.user_id
}

/**
 * Who is in this group, as the team's person cards with their rank pips.
 *
 * Everybody in the organisation is in exactly one group, so there is no
 * "add" that is not a move: moving somebody here takes them out of their
 * group, and removing them from here puts them back in Default. Nobody is
 * removed from Default; they leave it by being moved.
 */
export function MembersTab({ group, isAdmin }: { group: OrgGroupDetail; isAdmin: boolean }) {
  const queryClient = useQueryClient()
  const { members: membersQuery, team: teamQuery, groups: groupsQuery } = useGroupPeople(group.id, {
    active: true,
    isAdmin,
  })
  const move = useMoveMember()
  const [confirmMove, setConfirmMove] = useState<Move | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<OrgGroupMember | null>(null)

  const removeMutation = useMutation({
    mutationFn: (userId: string) => client.delete(`/portal/groups/${group.id}/members/${userId}`),
    onSuccess: () => {
      invalidateMembership(queryClient)
      setConfirmRemove(null)
    },
  })

  const members = membersQuery.data?.members ?? []
  const otherGroups = (groupsQuery.data?.groups ?? []).filter((g) => g.id !== group.id)
  const teamById = new Map((teamQuery.data?.members ?? []).map((m) => [m.user_id, m]))
  const rankFor = (member: OrgGroupMember): Rank => {
    const person = teamById.get(member.user_id)
    return person ? rankOf(person) : 'member'
  }

  if (membersQuery.isPending) return <PageLoading />

  return (
    <>
      {membersQuery.isError && <Banner title="Could not load the people in this group" />}
      {move.isError && <Banner title={refusalOf(move.error, 'The person was not moved. Try again.')} onDismiss={() => move.reset()} />}

      {members.length === 0 ? (
        <PageEmpty
          icon="person"
          title="No one in this group yet"
          hint={
            group.is_default
              ? 'Anyone not placed in another group is in Default.'
              : 'Move people here from other groups. They get this group’s tools and agents on their next sync.'
          }
        />
      ) : (
        <CardGrid label={`People in ${group.name}`}>
          {members.map((member) => {
            const name = nameOf(member)
            const rank = rankFor(member)
            return (
              <Card
                key={member.id}
                name={name}
                description={member.full_name ? member.email : undefined}
                badge={<RankPip rank={rank} />}
                chips={<RankChip rank={rank} />}
                meta={[`In this group since ${formatRelative(member.added_at)}`]}
                actions={
                  isAdmin && (
                    <>
                      {otherGroups.length > 0 && (
                        <Menu
                          label={`Move ${name} to another group`}
                          items={otherGroups.map((g) => ({
                            label: g.name,
                            onSelect: () => setConfirmMove({ userId: member.user_id, name, toGroupId: g.id, toGroupName: g.name }),
                          }))}
                          trigger={(props) => (
                            <Button {...props} variant="icon" size="sm" label={`Move ${name} to another group`} icon={<Icon name="stack" />} />
                          )}
                        />
                      )}
                      {!group.is_default && (
                        <Button
                          variant="icon"
                          size="sm"
                          label={`Remove ${name} from ${group.name}`}
                          icon={<Icon name="close" />}
                          onClick={() => setConfirmRemove(member)}
                        />
                      )}
                    </>
                  )
                }
              />
            )
          })}
        </CardGrid>
      )}

      <p className="help-line">
        Everyone here gets this group’s tools and agents on their next sync. Each person is in exactly one group, so
        moving someone here takes them out of theirs.
      </p>

      {confirmMove && (
        <ConfirmDialog
          title={`Move ${confirmMove.name} to ${confirmMove.toGroupName}?`}
          consequence={`${confirmMove.name} leaves ${group.name} and gets ${confirmMove.toGroupName}’s tools and agents instead, on their next sync.`}
          confirmLabel="Move"
          onCancel={() => setConfirmMove(null)}
          onConfirm={() => {
            move.mutate(confirmMove)
            setConfirmMove(null)
          }}
        />
      )}

      {confirmRemove && (
        <ConfirmDialog
          title={`Remove ${nameOf(confirmRemove)} from ${group.name}?`}
          consequence={`They go back to the Default group and get what igni ships instead of ${group.name}’s tools and agents, on their next sync.`}
          confirmLabel="Remove"
          danger
          busy={removeMutation.isPending}
          error={removeMutation.isError ? refusalOf(removeMutation.error, 'They were not removed. Try again.') : undefined}
          onCancel={() => setConfirmRemove(null)}
          onConfirm={() => removeMutation.mutate(confirmRemove.user_id)}
        />
      )}
    </>
  )
}
