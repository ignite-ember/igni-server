/**
 * Server › Models & limits › Server limits › Running at once: how many apps
 * each organisation may run at once, whether people count, the longest wait,
 * an organisation's priority and how fast waiting work moves up. A super
 * admin's; each row saves on its own.
 */

import { useState } from 'react'

import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import { CapRow } from '../limits/CapRow'
import { ApplyNote } from './ApplyNote'
import { KEEP_RUNNING, minutesOf } from './capacityText'
import type { PlatformCapacityCaps, PlatformCapacityCapsBody } from './types'
import { useCapacityCaps } from './useCapacity'

function Rows({ caps, save }: { caps: PlatformCapacityCaps; save: (body: PlatformCapacityCapsBody) => Promise<unknown> }) {
  const [countPeople, setCountPeople] = useState(caps.count_people)
  const [countSaved, flashCount] = useSavedFlash()
  const apply = async (change: Partial<PlatformCapacityCapsBody>) => {
    // `caps` is read again after each save, so one row never puts back another's old value.
    await save({
      max_running: caps.max_running,
      count_people: caps.count_people,
      default_priority: caps.default_priority,
      max_wait_s: caps.max_wait_s,
      aging_step_s: caps.aging_step_s,
      ...change,
    })
  }
  return (
    <>
      <CapRow
        label="Apps running at once in each organisation"
        hint="Apps and their spaces together. Each organisation can be given its own limit."
        initial={caps.max_running}
        min={1}
        max={100000}
        optional
        emptyLabel="No limit"
        onCommit={(v) => apply({ max_running: v })}
      />
      <SettingRow
        label="Count people's workspaces too"
        hint="Off: only apps and their spaces count toward the limits."
        saved={countSaved}
        control={
          <Switch
            label="Count people's workspaces too"
            checked={countPeople}
            onChange={async (on) => {
              setCountPeople(on)
              await apply({ count_people: on }).then(flashCount, () => setCountPeople(!on))
            }}
          />
        }
      />
      <CapRow
        label="Longest wait for room (minutes)"
        hint="A person or app waiting longer is told to try again later. Background work keeps its place."
        initial={minutesOf(caps.max_wait_s)}
        min={1}
        max={60}
        aboveMessage="At most 60 minutes."
        onCommit={(v) => apply({ max_wait_s: Math.round((v ?? 15) * 60) })}
      />
      <CapRow
        label="Priority of an organisation"
        hint="From 1 to 9; higher starts first when work waits. Each organisation can be given its own."
        initial={caps.default_priority}
        min={1}
        max={9}
        belowMessage="Between 1 and 9."
        aboveMessage="Between 1 and 9."
        onCommit={(v) => apply({ default_priority: v ?? 5 })}
      />
      <CapRow
        label="Waiting work moves up one priority every (minutes)"
        hint="So work with a low priority always starts in the end."
        initial={minutesOf(caps.aging_step_s)}
        min={0.5}
        max={10}
        step={0.5}
        belowMessage="At least half a minute."
        aboveMessage="At most 10 minutes."
        onCommit={(v) => apply({ aging_step_s: Math.round((v ?? 1) * 60) })}
      />
    </>
  )
}

/** The section, for a super admin; left out on a server without running limits. */
export function ServerRunningAtOnce() {
  const { read, save } = useCapacityCaps(true)
  if (!read.data) return null
  return (
    <DetailSection title="Running at once" description={`How much may run at once before more wait for room, in order. ${KEEP_RUNNING}`}>
      <ApplyNote applied={read.data} />
      <Rows caps={read.data} save={(body) => save.mutateAsync(body)} />
    </DetailSection>
  )
}
