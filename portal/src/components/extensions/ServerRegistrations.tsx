/** Server › All extensions, a super admin's: registrations waiting for the server's approval, those it approved, and those it revoked. */

import type { LicenceModuleStatus, LicensedModule, RegisteredClient } from '../../types'
import { CardGrid } from '../../ui/CardGrid'
import { DetailSection } from '../../ui/DetailSection'
import { moduleOf } from './modules'
import { RegistrationCard } from './RegistrationCard'
import type { ServiceDecision } from '../../hooks/useServiceDecision'
import './registration.css'

interface RegistrationsProps {
  registrations: RegisteredClient[]
  statuses: Map<LicensedModule, LicenceModuleStatus>
  busy: boolean
  onDecide: (registration: RegisteredClient, decision: ServiceDecision) => void
}

function Cards({ label, registrations, statuses, busy, onDecide }: RegistrationsProps & { label: string }) {
  return (
    <CardGrid label={label}>
      {registrations.map((registration) => {
        const mod = moduleOf(registration)
        return (
          <RegistrationCard
            key={registration.client_id}
            registration={registration}
            licence={mod ? statuses.get(mod) : undefined}
            busy={busy}
            onApprove={() => onDecide(registration, 'approve')}
            onRevoke={() => onDecide(registration, 'revoke')}
            onRemove={() => onDecide(registration, 'remove')}
          />
        )
      })}
    </CardGrid>
  )
}

/**
 * Extensions that registered with this server and wait for a super admin.
 * Anybody who can reach the server can ask, so each shows the thumbprint
 * to compare with the extension's own log before approving.
 */
export function WaitingForApproval(props: RegistrationsProps) {
  if (props.registrations.length === 0) return null
  return (
    <DetailSection
      title="Waiting for approval"
      count={props.registrations.length}
      className="services-card-pending"
      description="Check each thumbprint against the extension's own log. If it does not match, remove it. Approving offers it to every organisation on this server; each one's admins then enable it for themselves."
    >
      <Cards label="Extensions waiting for approval" {...props} />
    </DetailSection>
  )
}

/** Extensions the server revoked: offered to no organisation until approved again. */
export function RevokedOnServer(props: RegistrationsProps) {
  if (props.registrations.length === 0) return null
  return (
    <DetailSection
      title="Revoked for every organisation"
      count={props.registrations.length}
      description="No organisation is offered these. Approve one again to offer it to every organisation, or remove it."
    >
      <Cards label="Revoked extensions" {...props} />
    </DetailSection>
  )
}

/** What the server approved: offered to every organisation, each card saying how many enabled it. */
export function ApprovedOnServer(props: RegistrationsProps) {
  if (props.registrations.length === 0) return null
  return (
    <DetailSection title="Approved for every organisation" count={props.registrations.length}>
      <Cards label="Approved extensions" {...props} />
    </DetailSection>
  )
}
