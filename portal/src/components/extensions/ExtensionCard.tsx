import type { OrganisationExtension } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { StatusChip } from '../../ui/StatusChip'
import { extensionName, isNew, orgExtensionPath } from './orgExtensions'
import type { OrgDecision } from '../../hooks/useOrgExtensionDecision'

/**
 * One offered extension, as the organisation in the switcher sees it:
 * whether it is enabled here, New until it decides, and Enable or Disable
 * for it. Nothing of the server or of other organisations: that is on
 * Server › All extensions.
 */
export function ExtensionCard({
  extension,
  busy,
  onDecide,
}: {
  extension: OrganisationExtension
  busy: boolean
  onDecide: (decision: OrgDecision) => void
}) {
  return (
    <Card
      name={extensionName(extension)}
      to={orgExtensionPath(extension.client_id)}
      tile={<Icon name="puzzle" />}
      description={extension.extension?.description || `From ${extension.name}.`}
      chips={
        <>
          {extension.approved ? (
            <StatusChip status="ok">Enabled here</StatusChip>
          ) : (
            <StatusChip status="off">Not enabled here</StatusChip>
          )}
          {isNew(extension) && <Chip>New</Chip>}
        </>
      }
      meta={[
        extension.extension?.version,
        extension.decided_at ? (
          <span key="when" title={formatExact(extension.decided_at)}>
            {extension.approved ? 'Enabled' : 'Disabled'} {formatRelative(extension.decided_at)}
          </span>
        ) : undefined,
      ]}
      actions={
        extension.approved ? (
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onDecide('revoke')}>
            Disable
          </Button>
        ) : (
          <Button size="sm" variant="primary" disabled={busy} onClick={() => onDecide('approve')}>
            Enable
          </Button>
        )
      }
    />
  )
}
