/** Where an extension is enabled, on its page for the super admin: read-only, each organisation decides for itself. */

import type { RegisteredClientDetail } from '../../types'
import { DetailSection } from '../../ui/DetailSection'

export function ServiceEnabledInSection({ registration }: { registration: RegisteredClientDetail }) {
  const enabled = registration.enabled_in ?? []
  return (
    <DetailSection
      title="Enabled in"
      count={enabled.length}
      footer={
        <span className="help-line">
          Every organisation is offered it while it is approved for this server, and its admins enable it or leave it
          off. Revoking it here stops it in every organisation at once.
        </span>
      }
    >
      {enabled.length > 0 ? (
        <ul className="services-enabled-in" aria-label="Organisations it is enabled in">
          {enabled.map((org) => (
            <li key={org.org_id}>{org.display_name || org.slug}</li>
          ))}
        </ul>
      ) : (
        <p className="help-line">No organisation has enabled it yet.</p>
      )}
    </DetailSection>
  )
}
