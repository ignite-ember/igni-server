import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { Callout } from '../../ui/Callout'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'

/** What turning unchecked mode on removes, said once, here and in the docs. */
export const UNCHECKED_REMOVES =
  'Every tool call runs with no check at all: no approval, no safety guard, no protected files, no blocked commands and no rules.'

/**
 * Whether the group's people may switch igni into unchecked mode: one
 * switch, saved as it flips, on the group's own page. Off by default. igni
 * refuses the mode unless the signed group pack allows it.
 */
export function GroupUnchecked({
  groupId,
  current,
  isAdmin,
}: {
  groupId: string
  current: boolean | undefined
  isAdmin: boolean
}) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const on = current === true

  const setAllowed = useMutation({
    mutationFn: (allow: boolean) =>
      client.patch(`/portal/groups/${groupId}`, { allow_unchecked: allow }).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      flash()
    },
  })

  return (
    <>
      {isAdmin ? (
        <Switch
          checked={on}
          onChange={(next) => setAllowed.mutate(next)}
          label="Allow unchecked mode"
          showLabel
          disabled={setAllowed.isPending}
          saved={saved}
        />
      ) : (
        <p className="radio-card-title" style={{ margin: 0 }}>
          {on ? 'Allowed' : 'Not allowed'}
        </p>
      )}
      {on && (
        <Callout tone="attention">
          People in this group can switch igni into unchecked mode. {UNCHECKED_REMOVES}
        </Callout>
      )}
      {setAllowed.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(setAllowed.error, 'Failed to change unchecked mode')}
        </p>
      )}
    </>
  )
}
