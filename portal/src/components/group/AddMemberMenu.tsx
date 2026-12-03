import { useState } from 'react'

import type { GroupMode } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Dialog } from '../../ui/Dialog'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'
import { useGroupPeople } from './useGroupPeople'
import { Monogram } from '../../ui/Monogram'
import { useMoveMember, type Move } from './useMoveMember'
import { modeShift } from './modeShift'
import { MoveConsequence } from './MoveConsequence'

/** The People tab's one action: pick someone from the organisation and move them into this group. */
export function AddMemberMenu({ groupId, groupName, groupMode }: { groupId: string; groupName: string; groupMode?: GroupMode }) {
  const { members, team, memberships, groups } = useGroupPeople(groupId, { active: true, isAdmin: true })
  const move = useMoveMember()
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [confirmMove, setConfirmMove] = useState<(Move & { fromGroup: string | undefined; fromMode: GroupMode | undefined }) | null>(null)

  const here = new Set((members.data?.members ?? []).map((m) => m.user_id))
  const currentGroupOf = new Map(
    (memberships.data?.memberships ?? []).filter((x) => x.group_id !== groupId).map((x) => [x.user_id, x.group_name]),
  )
  const modeOfGroup = new Map((groups.data?.groups ?? []).map((g) => [g.id, g.mode]))
  const currentModeOf = new Map((memberships.data?.memberships ?? []).map((x) => [x.user_id, modeOfGroup.get(x.group_id)]))
  const f = filter.trim().toLowerCase()
  const people = (team.data?.members ?? [])
    .filter((m) => m.status === 'active')
    .filter((m) => !f || (m.full_name?.toLowerCase().includes(f) ?? false) || m.email.toLowerCase().includes(f))

  const close = () => {
    setOpen(false)
    setFilter('')
  }

  return (
    <>
      <Button variant="primary" busy={memberships.isPending} onClick={() => setOpen(true)} icon={<Icon name="person" />}>
        Move someone here
      </Button>

      {open && (
        <Dialog title={`Move someone to ${groupName}`} onClose={close}>
          <p style={{ margin: 0 }}>Each person is in exactly one group. Moving someone here takes them out of the group they are in now.</p>
          <TextInput aria-label="Search people" placeholder="Filter by name or email" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {people.length === 0 ? (
            <p className="faint small">No one matches. Try a different search.</p>
          ) : (
            <div role="listbox" aria-label="People" className="form-stack" style={{ gap: 'var(--space-1)' }}>
              {people.map((m) => {
                const isHere = here.has(m.user_id)
                const where = currentGroupOf.get(m.user_id)
                const name = m.full_name ?? m.email
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    aria-disabled={isHere || undefined}
                    className="overflow-item menu-item"
                    disabled={isHere}
                    onClick={() => {
                      close()
                      setConfirmMove({
                        userId: m.user_id,
                        name,
                        toGroupId: groupId,
                        toGroupName: groupName,
                        fromGroup: where,
                        fromMode: currentModeOf.get(m.user_id),
                      })
                    }}
                  >
                    <Monogram name={name} size={24} />
                    <span className="menu-item-text">
                      <span>{name}</span>
                      <span className="menu-item-desc">
                        {[m.full_name ? m.email : null, isHere ? 'Already here' : where ? `Currently in ${where}` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </Dialog>
      )}

      {confirmMove && (
        <ConfirmDialog
          title={`Move ${confirmMove.name} to ${groupName}?`}
          consequence={
            <MoveConsequence
              text={
                confirmMove.fromGroup
                  ? `${confirmMove.name} leaves ${confirmMove.fromGroup} and gets ${groupName}’s tools and agents instead, right away.`
                  : `${confirmMove.name} leaves the group they are in now and gets ${groupName}’s tools and agents instead, right away.`
              }
              shift={modeShift(confirmMove.name, confirmMove.fromMode, groupMode)}
            />
          }
          confirmLabel="Move"
          onCancel={() => setConfirmMove(null)}
          onConfirm={() => {
            move.mutate(confirmMove)
            setConfirmMove(null)
          }}
        />
      )}
    </>
  )
}
