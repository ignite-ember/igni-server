import { Link } from 'react-router-dom'

import { clientPath, KIND_LABEL } from '../../lib/registeredClients'
import type { LicenceModuleStatus, RegisteredClient } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { StatusChip } from '../../ui/StatusChip'
import { LicenceChip } from './LicenceChip'
import { CLIENT_STATE, licenceMeta } from './modules'

/**
 * One registration as a card: its state, licence and kind as chips, the
 * thumbprint to compare while it waits, and the decisions a super admin
 * can make on it. Shared by Extensions and Platform; on an extension each
 * decision says it is the server's, and how many organisations enabled it
 * links to the list of them, where each can be disabled on its own.
 */
export function RegistrationCard({
  registration,
  licence,
  busy,
  onApprove,
  onRevoke,
  onRemove,
}: {
  registration: RegisteredClient
  licence: LicenceModuleStatus | undefined
  busy: boolean
  onApprove: () => void
  onRevoke: () => void
  onRemove: () => void
}) {
  const state = CLIENT_STATE[registration.state]
  const pending = registration.state === 'pending'
  const extension = registration.extension
  const platform = registration.kind === 'platform'
  const name = registration.name
  const scope = platform ? { approve: '', revoke: '', remove: '' } : { approve: ' for the server', revoke: ' for the whole server', remove: ' from the server' }
  return (
    <Card
      name={name}
      to={clientPath(registration)}
      tile={<Icon name={platform ? 'stack' : 'puzzle'} />}
      description={
        <>
          {extension
            ? extension.description || `Ships ${extension.name}.`
            : platform
              ? 'A platform client ships no extension.'
              : 'Has not uploaded its extension yet.'}
          {pending && (
            <span className="extension-thumbprint">
              <span className="faint small">Key thumbprint: compare with its log</span>
              <code className="mono" aria-label={`Thumbprint of ${name}`}>
                {registration.thumbprint}
              </code>
            </span>
          )}
        </>
      }
      problem={registration.held_version ? `Its update ${registration.held_version} asks for more than you approved. Open it to decide.` : undefined}
      chips={
        <>
          <StatusChip status={state.status}>{state.word}</StatusChip>
          {licence && <LicenceChip status={licence} />}
          <Chip>{KIND_LABEL[registration.kind]}</Chip>
        </>
      }
      meta={[
        extension?.version,
        <span key="when" title={formatExact(registration.created_at)}>
          Registered {formatRelative(registration.created_at)}
        </span>,
        registration.state === 'approved' && registration.kind === 'service' && registration.approved_organisations !== undefined ? (
          <Link key="enabled" to={`${clientPath(registration)}#enabled-in`}>
            {registration.approved_organisations === 1 ? 'Enabled in 1 organisation' : `Enabled in ${registration.approved_organisations} organisations`}
          </Link>
        ) : undefined,
        ...(licence ? licenceMeta(licence) : []),
      ]}
      actions={
        <>
          {registration.state !== 'approved' && (
            <Button variant="icon" size="sm" label={`Approve ${name}${scope.approve}`} icon={<Icon name="check" />} disabled={busy} onClick={onApprove} />
          )}
          {registration.state === 'approved' && (
            <Button variant="icon" size="sm" label={`Revoke ${name}${scope.revoke}`} icon={<Icon name="slash" />} disabled={busy} onClick={onRevoke} />
          )}
          {registration.state !== 'approved' && (
            <Button variant="icon" size="sm" label={`Remove ${name}${scope.remove}`} icon={<Icon name="trash" />} disabled={busy} onClick={onRemove} />
          )}
          <a
            className="button button--icon button--sm"
            href={registration.base_url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${name}'s website`}
            title={registration.base_url}
          >
            <Icon name="external" />
          </a>
        </>
      }
    />
  )
}
