import { Link } from 'react-router-dom'

import { clientPath } from '../../lib/registeredClients'
import type { LicenceModuleStatus, OrganisationExtension, RegisteredClient } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { StatusChip } from '../../ui/StatusChip'
import { LicenceChip } from './LicenceChip'
import { licenceMeta } from './modules'
import { extensionName, isNew } from './orgExtensions'
import type { OrgDecision } from '../../hooks/useOrgExtensionDecision'
import './extensions.css'

/** What a super admin adds to a card: the server's registration, its licence, and revoking it everywhere. */
export interface ServerSide {
  registration: RegisteredClient
  licence: LicenceModuleStatus | undefined
  busy: boolean
  onRevoke: () => void
}

/** "Enabled in 3 organisations", linked to the list on its page; nothing from an older server without the count. */
export function EnabledIn({ registration }: { registration: RegisteredClient }) {
  const count = registration.approved_organisations
  if (count === undefined) return null
  return (
    <Link className="text-link" to={`${clientPath(registration)}#enabled-in`}>
      {count === 1 ? 'Enabled in 1 organisation' : `Enabled in ${count} organisations`}
    </Link>
  )
}

/**
 * One offered extension: whether the organisation in the switcher has it
 * enabled, New until it decides, and Enable or Disable for it. A super
 * admin also sees, set apart under "Every organisation", the licence, how
 * many organisations enabled it and revoking it for the whole server.
 */
export function ExtensionCard({
  extension,
  busy,
  onDecide,
  server,
}: {
  extension: OrganisationExtension
  busy: boolean
  onDecide: (decision: OrgDecision) => void
  server?: ServerSide
}) {
  const name = extensionName(extension)
  const registration = server?.registration
  return (
    <Card
      name={name}
      to={clientPath({ kind: 'service', client_id: extension.client_id })}
      tile={<Icon name="puzzle" />}
      description={extension.extension?.description || `From ${extension.name}.`}
      problem={registration?.held_version ? `Its update ${registration.held_version} asks for more than you approved. Open it to decide.` : undefined}
      chips={
        <>
          {extension.approved ? (
            <StatusChip status="ok">Enabled here</StatusChip>
          ) : (
            <StatusChip status="off">Not enabled here</StatusChip>
          )}
          {isNew(extension) && <Chip>New</Chip>}
          {server?.licence && <LicenceChip status={server.licence} />}
        </>
      }
      meta={[
        extension.extension?.version,
        extension.decided_at ? (
          <span key="when" title={formatExact(extension.decided_at)}>
            {extension.approved ? 'Enabled' : 'Disabled'} {formatRelative(extension.decided_at)}
          </span>
        ) : undefined,
        <a key="url" className="text-link" href={extension.service_url} target="_blank" rel="noopener noreferrer">
          {extension.service_url}
        </a>,
        ...(server?.licence ? licenceMeta(server.licence) : []),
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
      extra={
        server && registration ? (
          <div className="extension-server-side" role="group" aria-label={`${name} on every organisation`}>
            <span className="extension-server-side-label">Every organisation</span>
            <EnabledIn registration={registration} />
            <Button
              size="sm"
              variant="danger"
              disabled={server.busy}
              onClick={server.onRevoke}
              aria-label={`Revoke ${registration.name} for every organisation`}
            >
              Revoke for every organisation
            </Button>
          </div>
        ) : undefined
      }
    />
  )
}
