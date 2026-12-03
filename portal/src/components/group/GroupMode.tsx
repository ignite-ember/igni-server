import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupMode as Mode } from '../../types'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { RadioCards } from '../../ui/RadioCards'
import { SavedTick } from '../../ui/SavedTick'
import { useSavedFlash } from '../../ui/useSavedFlash'
import { countOf } from '../../utils/plural'

/** The three places igni can run, in the order they are offered. */
const MODES: readonly { mode: Mode; label: string; means: string }[] = [
  {
    mode: 'local_and_cloud',
    label: 'This computer and the cloud',
    means: 'People choose in the desktop app between igni on their computer and their own igni in the cloud.',
  },
  {
    mode: 'local',
    label: 'This computer only',
    means: "igni runs only on people's computers. Their cloud igni is switched off, and what it holds is kept.",
  },
  {
    mode: 'cloud',
    label: 'Cloud only',
    means: "The desktop app connects only to people's igni in the cloud. Nothing runs on their computers.",
  },
]

/** What a mode is called; an unknown one reads as the default, which is what igni treats it as. */
function specOf(mode: Mode | undefined) {
  return MODES.find((spec) => spec.mode === mode) ?? MODES[0]
}

/** The inline confirmation once a change is saved, including what happens to people right now. */
function savedMessage(from: Mode, to: Mode): string {
  if (to === 'local') return "Saved: igni runs on people's computers only"
  if (to === 'cloud' && from === 'local_and_cloud') {
    return 'Saved: people using igni on their computer move to the cloud when their current run ends'
  }
  if (to === 'cloud') return 'Saved: igni runs in the cloud only'
  return 'Saved: people choose between their computer and the cloud'
}

/** The confirmation one change of mode asks for: what it does to the group's people, with counts where known. */
interface ModeConfirmation {
  title: string
  consequence: string
  confirmLabel: string
  danger: boolean
}

function confirmationFor(
  to: Mode,
  { groupName, memberCount, cloudCount }: { groupName: string; memberCount?: number; cloudCount?: number },
): ModeConfirmation {
  const known = memberCount !== undefined && cloudCount !== undefined
  if (to === 'local') {
    const who = !known
      ? `Anyone in ${groupName} who is using igni in the cloud is moved back to igni on their computer now.`
      : cloudCount === 0
        ? `Nobody in ${groupName} is using igni in the cloud now.`
        : `The ${countOf(cloudCount, 'person', 'people')} in ${groupName} using igni in the cloud ${cloudCount === 1 ? 'is' : 'are'} moved back to igni on their computer now.`
    return {
      title: "Run igni on people's computers only?",
      consequence: `${who} Their cloud igni is switched off; what it holds is kept, and comes back if you change this again.`,
      confirmLabel: 'Switch off the cloud',
      danger: true,
    }
  }
  if (to === 'cloud') {
    const onComputers = known ? Math.max(memberCount - cloudCount, 0) : undefined
    const who =
      onComputers === undefined
        ? `Anyone in ${groupName} using igni on their computer moves to the cloud when their current run ends; a run gets up to 10 minutes to finish.`
        : onComputers === 0
          ? `Everyone in ${groupName} already uses igni in the cloud.`
          : `The ${countOf(onComputers, 'person', 'people')} in ${groupName} using igni on their computer ${onComputers === 1 ? 'moves' : 'move'} to the cloud when their current run ends; a run gets up to 10 minutes to finish.`
    return {
      title: 'Run igni in the cloud only?',
      consequence: `${who} After that, nothing runs on their computers.`,
      confirmLabel: 'Move to the cloud',
      danger: false,
    }
  }
  const who = memberCount === undefined ? `People in ${groupName}` : `The ${countOf(memberCount, 'person', 'people')} in ${groupName}`
  return {
    title: 'Let people choose where igni runs?',
    consequence: `${who} can switch themselves between their computer and the cloud in the desktop app, right away. Nobody is moved now.`,
    confirmLabel: 'Let them choose',
    danger: false,
  }
}

/**
 * Where igni runs for this group's people: three explained choices, each
 * confirmed first with what it does to the group's people right away.
 *
 * The desktop app reads this from the signed group pack and from the
 * server, and the server enforces `local` itself: a local-only person's
 * cloud igni is switched off and cannot sign in. Editable on the Default
 * group too: it is where igni runs, not what igni ships.
 */
export function GroupMode({
  groupId,
  groupName = 'this group',
  memberCount,
  cloudCount,
  current,
  isAdmin,
}: {
  groupId: string
  groupName?: string
  memberCount?: number
  cloudCount?: number
  current: Mode | undefined
  isAdmin: boolean
}) {
  const queryClient = useQueryClient()
  const now = specOf(current)
  const [confirming, setConfirming] = useState<Mode | null>(null)
  const [message, setMessage] = useState('')
  const [saved, flash] = useSavedFlash(6000)

  const setMode = useMutation({
    mutationFn: (mode: Mode) => client.patch(`/portal/groups/${groupId}`, { mode }).then((r) => r.data),
    onSuccess: (_data, mode) => {
      queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      setMessage(savedMessage(now.mode, mode))
      flash()
    },
  })

  const choose = (mode: Mode) => {
    if (mode !== now.mode) setConfirming(mode)
  }

  if (!isAdmin) {
    return (
      <div>
        <p className="radio-card-title" style={{ margin: 0 }}>
          {now.label}
        </p>
        <p className="small muted" style={{ margin: 0 }}>
          {now.means}
        </p>
      </div>
    )
  }

  const confirmation = confirming && confirmationFor(confirming, { groupName, memberCount, cloudCount })

  return (
    <>
      <RadioCards
        legend="Where igni runs"
        value={now.mode}
        disabled={setMode.isPending}
        onChange={choose}
        options={MODES.map((spec) => ({ value: spec.mode, title: spec.label, label: spec.label, description: spec.means }))}
      />
      <SavedTick shown={saved} label={message} />
      {setMode.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(setMode.error, 'Failed to change where igni runs')}
        </p>
      )}

      {confirming && confirmation && (
        <ConfirmDialog
          title={confirmation.title}
          consequence={confirmation.consequence}
          confirmLabel={confirmation.confirmLabel}
          danger={confirmation.danger}
          onCancel={() => setConfirming(null)}
          onConfirm={() => {
            const mode = confirming
            setConfirming(null)
            setMode.mutate(mode)
          }}
        />
      )}
    </>
  )
}
