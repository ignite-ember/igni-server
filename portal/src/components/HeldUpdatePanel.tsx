import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../ui/dates'
import client from '../api/client'
import { refusalOf } from '../api/refusal'
import type { HeldExtensionUpdate, RegisteredClient } from '../types'

export type HeldUpdateDecision = 'approve' | 'reject'

/**
 * A newer version of an approved service's extension that asks for more
 * than the version the super admin approved: a host, a path, a secret, a
 * tool, a hook, a prompt section.
 *
 * igni server holds it: machines keep receiving the approved version
 * until somebody decides here. Approving makes it the version every
 * machine receives; rejecting discards it, and the service stays on the
 * approved one until it uploads another. Each decision is recorded in
 * the audit trail with what was added.
 */
export function HeldUpdatePanel({ held }: { held: HeldExtensionUpdate }) {
  const [asking, setAsking] = useState<'approve' | 'reject' | null>(null)
  const queryClient = useQueryClient()
  const decide = useMutation({
    mutationFn: (decision: HeldUpdateDecision) => {
      // Each path written out whole, so the route check can match it.
      const id = encodeURIComponent(held.client_id)
      if (decision === 'approve') return client.post<RegisteredClient>(`/portal/clients/${id}/held-update/approve`)
      return client.post<RegisteredClient>(`/portal/clients/${id}/held-update/reject`)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
      void queryClient.invalidateQueries({ queryKey: ['registered-client', held.client_id] })
    },
  })
  const added = held.comparison.added
  const approved = held.approved_version ?? 'the approved version'

  return (
    <section aria-labelledby="held-update" className="detail-section service-section services-card-pending">
      <div className="sd-col sd-col--loose">
        <div className="sd-col">
          <div className="sd-row">
            <h2 className="detail-section-title" id="held-update">
              Update asks for more
            </h2>
            <Chip tone="attention">Version {held.version} held</Chip>
          </div>
          <span className="small">
            {held.service} uploaded version {held.version} of {held.name}{' '}
            <span title={formatExact(held.uploaded_at)}>{formatRelative(held.uploaded_at)}</span>. It asks for more than version {approved}, the one you
            approved, so people&apos;s machines keep receiving version {approved} until you decide.
          </span>
        </div>

        <div className="sd-col">
          <h3 className="service-part-heading">
            What it adds
          </h3>
          <ul className="service-list" aria-label="What it adds">
            {added.map((grant) => (
              <li key={`${grant.kind}:${grant.item}`}>
                <span className="sd-strong">{grant.label}:</span> <code className="service-code">{grant.item}</code>
                {grant.was !== null && <span className="muted"> (was {grant.was})</span>}
              </li>
            ))}
          </ul>
          <span className="small muted">
            Everything else it asks for, version {approved} already had. The rest of this page describes version{' '}
            {approved}.
          </span>
        </div>

        {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}

        <div className="sd-row">
          <Button
            variant="primary"
            disabled={decide.isPending}
            onClick={() => setAsking('approve')}
            aria-label={`Approve version ${held.version} of ${held.name}`}
          >
            Approve
          </Button>
          <Button
            variant="danger"
            disabled={decide.isPending}
            onClick={() => setAsking('reject')}
            aria-label={`Reject version ${held.version} of ${held.name}`}
          >
            Reject
          </Button>
        </div>
        <span className="small muted">
          Approve, and every machine it is on for receives version {held.version}. Reject, and it is discarded:{' '}
          {held.service} stays on version {approved} until it uploads another.
        </span>
      </div>
      {asking && (
        <ConfirmDialog
          danger={asking === 'reject'}
          title={asking === 'approve' ? `Approve version ${held.version} of ${held.name}?` : `Reject version ${held.version} of ${held.name}?`}
          confirmLabel={asking === 'approve' ? 'Approve' : 'Reject'}
          busy={decide.isPending}
          onConfirm={() => {
            decide.mutate(asking)
            setAsking(null)
          }}
          onCancel={() => setAsking(null)}
          consequence={
            <p>
              {asking === 'approve'
                ? `Every person's machine it is on, in every organisation, receives version ${held.version} with what it adds.`
                : `Version ${held.version} is discarded; ${held.service} stays on version ${approved} until it uploads another.`}
            </p>
          }
        />
      )}
    </section>
  )
}
