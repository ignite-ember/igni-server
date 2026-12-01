import { useState } from 'react'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Dialog } from '../../ui/Dialog'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'

import type { TeamMember } from '../../types'

export function AddMemberMenu({
  members,
  memberUserIds,
  currentGroupOf,
  onMove,
  movePending,
}: {
  members: TeamMember[]
  memberUserIds: Set<string>
  /** Everybody not in this group → the one group they are in now. */
  currentGroupOf: Map<string, string>
  onMove: (userId: string) => void
  movePending: boolean
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  const [confirmMove, setConfirmMove] = useState<{ id: string; name: string; fromGroup: string | undefined } | null>(
    null
  )

  const filtered = members.filter((m) => {
    const f = filter.toLowerCase()
    return (
      !f ||
      (m.full_name?.toLowerCase().includes(f) ?? false) ||
      (m.email?.toLowerCase().includes(f) ?? false)
    )
  })

  function handleSelect(userId: string) {
    const user = members.find((m) => m.id === userId)
    if (!user) return
    if (memberUserIds.has(userId)) return
    setConfirmMove({ id: userId, name: user.full_name ?? user.email ?? userId, fromGroup: currentGroupOf.get(userId) })
  }

  function doMove(userId: string) {
    onMove(userId)
    setOpen(false)
    setFilter('')
  }

  return (
    <>
      <Button onClick={() => setOpen(true)} icon={<Icon name="person" />}>
        Move someone here
      </Button>

      {open && (
        <Dialog
          title="Move someone here"
          onClose={() => {
            setOpen(false)
            setFilter('')
          }}
        >
          <p>Everybody is in exactly one group. Moving someone here takes them out of the group they are in now.</p>
          <TextInput aria-label="Search members" placeholder="Filter by name or email" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {filtered.length === 0 ? (
            <p className="faint small">No matches. Try a different search.</p>
          ) : (
            <div role="listbox" aria-label="Members" className="form-stack" style={{ gap: 'var(--space-1)' }}>
              {filtered.map((m) => {
                const here = memberUserIds.has(m.id)
                const where = currentGroupOf.get(m.id)
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    aria-disabled={here || undefined}
                    className="overflow-item menu-item"
                    disabled={here || (!m.full_name && !m.email)}
                    onClick={() => handleSelect(m.id)}
                  >
                    <span className="menu-item-text">
                      <span>{m.full_name ?? m.email ?? m.id}</span>
                      <span className="menu-item-desc">
                        {[m.full_name ? m.email : null, here ? 'Already here' : where ? `Currently in ${where}` : null].filter(Boolean).join(' · ')}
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
          title={`Move "${confirmMove.name}" to this group?`}
          consequence={
            confirmMove.fromGroup ? (
              <>
                This member is in <strong>{confirmMove.fromGroup}</strong>. Moving them here takes them out of it.
              </>
            ) : (
              'Moving them here takes them out of the group they are in now.'
            )
          }
          confirmLabel={movePending ? 'Moving…' : 'Move member'}
          busy={movePending}
          onCancel={() => setConfirmMove(null)}
          onConfirm={() => {
            doMove(confirmMove.id)
            setConfirmMove(null)
          }}
        />
      )}
    </>
  )
}
