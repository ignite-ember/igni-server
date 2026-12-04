/** A registration's key thumbprint, how to check it, and where it came from: first on its page, because it says the registration is genuine at all. */

import type { RegisteredClientDetail } from '../../types'
import { formatExact, formatRelative } from '../../ui/dates'
import './registration.css'

export function ThumbprintSection({ registration }: { registration: RegisteredClientDetail }) {
  const pending = registration.state === 'pending'
  const platform = registration.kind === 'platform'
  return (
    <section aria-labelledby="service-thumbprint" className={pending ? 'detail-section services-card-pending' : 'detail-section'}>
      <div className="detail-section-head">
        <h2 className="detail-section-title" id="service-thumbprint">
          Key thumbprint
        </h2>
      </div>
      <code className="services-thumbprint" aria-label="Key thumbprint">
        {registration.thumbprint}
      </code>
      <p className="help-line">
        Approve only if this matches, character for character, the thumbprint {registration.name} printed in its own log
        when it started. Anybody who can reach igni can register under any name; only the thumbprint says this
        registration{platform ? '' : ', and the extension below,'} came from the one you started.
      </p>
      <dl className="facts">
        <dt>Website</dt>
        <dd>
          <a className="text-link services-detail" href={registration.base_url} target="_blank" rel="noopener noreferrer">
            {registration.base_url}
          </a>
        </dd>
        {registration.redirect_uris.length > 0 && (
          <>
            <dt>Returns people to</dt>
            <dd className="services-detail">{registration.redirect_uris.join(', ')}</dd>
          </>
        )}
        <dt>Client ID</dt>
        <dd className="services-detail">{registration.client_id}</dd>
        <dt>Registered</dt>
        <dd title={formatExact(registration.created_at)}>{formatRelative(registration.created_at)}</dd>
        {registration.decided_at && (
          <>
            <dt>{registration.state === 'revoked' ? 'Revoked' : 'Approved'}</dt>
            <dd title={formatExact(registration.decided_at)}>{formatRelative(registration.decided_at)}</dd>
          </>
        )}
      </dl>
    </section>
  )
}
