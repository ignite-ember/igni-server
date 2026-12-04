import type { LicenceModuleStatus } from '../../types'
import { Card } from '../../ui/Card'
import { Icon } from '../../ui/Icon'
import { LicenceChip } from './LicenceChip'
import { licenceMeta, MODULE_DESCRIPTIONS, MODULE_NAMES } from './modules'

/** A paid extension this server's licence knows about that has not connected yet. */
export function AvailableCard({ status }: { status: LicenceModuleStatus }) {
  const name = MODULE_NAMES[status.module]
  return (
    <Card
      name={name}
      tile={<Icon name="puzzle" />}
      description={MODULE_DESCRIPTIONS[status.module] ?? undefined}
      problem={status.state === 'grace' || status.state === 'read_only' ? status.message : undefined}
      chips={<LicenceChip status={status} />}
      meta={licenceMeta(status)}
    />
  )
}
