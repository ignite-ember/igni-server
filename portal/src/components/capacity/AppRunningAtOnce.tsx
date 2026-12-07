/**
 * An app's Cloud tab, in its Cloud workspace section: how many of this app
 * and its spaces may run at once, at most the organisation's limit, and its
 * priority when the organisation lets apps choose one. An org admin's; each
 * row saves on its own.
 */

import { SettingRow } from '../../ui/SettingRow'
import { CapRow } from '../limits/CapRow'
import { ApplyNote } from './ApplyNote'
import { KEEP_RUNNING } from './capacityText'
import type { AppCapacity } from './types'
import { useAppCapacity } from './useCapacity'
import './capacity.css'

/** "At most 10, the organisation's limit." */
function orgRefusal(limit: number): string {
  return `At most ${limit}, the organisation's limit.`
}

export function AppRunningAtOnce({ appId, canEdit }: { appId: string; canEdit: boolean }) {
  const { read, save } = useAppCapacity(appId, canEdit)
  const capacity = read.data
  if (!canEdit || !capacity) return null
  const org = capacity.organisation
  const apply = async (change: Partial<AppCapacity['own']>) => {
    // `capacity` is read again after each save, so one row never puts back the other's old value.
    await save.mutateAsync({ ...capacity.own, ...change })
  }
  const between = `Between ${org.app_priority_min} and ${org.app_priority_max} in this organisation.`
  return (
    <>
      <ApplyNote applied={capacity} />
      <CapRow
        label="Running at once (this app and its spaces)"
        hint={
          <>
            {org.max_running === null ? `No organisation limit applies. ${KEEP_RUNNING}` : `${orgRefusal(org.max_running)} ${KEEP_RUNNING}`}
            {capacity.capped_by === 'organisation' && org.max_running !== null && (
              <span className="capacity-capped" data-testid="app-capped">
                {`${org.max_running}, the organisation's limit, applies.`}
              </span>
            )}
          </>
        }
        initial={capacity.own.max_running}
        min={1}
        max={org.max_running}
        aboveMessage={org.max_running === null ? undefined : orgRefusal(org.max_running)}
        optional
        emptyLabel="Organisation's limit"
        onCommit={(v) => apply({ max_running: v })}
      />
      {org.app_priority_min < org.app_priority_max ? (
        <CapRow
          label="Priority"
          hint={`${between} Higher starts first when work waits.`}
          initial={capacity.own.priority}
          min={org.app_priority_min}
          max={org.app_priority_max}
          belowMessage={between}
          aboveMessage={between}
          optional
          emptyLabel={`Organisation's, ${org.priority}`}
          onCommit={(v) => apply({ priority: v })}
        />
      ) : (
        <SettingRow label="Priority" control={<span className="help-line">Priority {capacity.effective.priority}, set by your organisation</span>} />
      )}
    </>
  )
}
