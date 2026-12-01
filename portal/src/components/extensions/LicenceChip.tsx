import type { LicenceModuleStatus } from '../../types'
import { StatusChip } from '../../ui/StatusChip'
import { LICENCE_STATE } from './modules'

/** Where a paid module's licence stands, as a chip; its message is one hover away. */
export function LicenceChip({ status }: { status: LicenceModuleStatus }) {
  const s = LICENCE_STATE[status.state]
  return (
    <StatusChip status={s.status} title={status.message ?? undefined}>
      {s.word}
    </StatusChip>
  )
}
