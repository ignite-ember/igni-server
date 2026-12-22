import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AuditChainFault, AuditChainReport } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { SettingRow } from '../../ui/SettingRow'
import { StatusChip } from '../../ui/StatusChip'

const FAULTS: Record<AuditChainFault, string> = {
  missing: 'an event is missing',
  relinked: 'an event no longer follows the one before it',
  altered: "an event's contents were changed after it was written",
}

/** Walks the trail as a hash chain on request; says it is intact up to which event, or where and how it breaks. */
export function AuditChainCheck() {
  const check = useMutation({
    mutationFn: () => client.get<AuditChainReport>('/portal/audit-events/verify').then((r) => r.data),
  })
  const report = check.data

  return (
    <div className="form-stack">
      <SettingRow
        label="Verify the trail"
        hint="Each event carries the hash of the one before it, so a changed, inserted or removed event shows here."
        control={
          <Button size="sm" busy={check.isPending} onClick={() => check.mutate()}>
            Verify
          </Button>
        }
      />
      {check.isError && <Banner title="Could not verify the trail">{refusalOf(check.error)}</Banner>}
      {report && report.intact && (
        <p className="help-line">
          <StatusChip status="ok">Intact</StatusChip>{' '}
          {report.verified === 0
            ? 'No events to check yet.'
            : `${report.verified.toLocaleString()} events, #${report.first_seq.toLocaleString()} to #${report.head_seq?.toLocaleString()}.`}
          {report.checkpoint_seq !== null && ` Retention removed events up to #${report.checkpoint_seq.toLocaleString()}.`}
          {report.head_hash && (
            <>
              {' '}
              Latest hash <span className="mono">{report.head_hash}</span>: keep a copy elsewhere to notice a rewrite.
            </>
          )}
        </p>
      )}
      {report && report.broken && (
        <Banner title={`The trail breaks at event #${report.broken.seq.toLocaleString()}`}>
          {`Here ${FAULTS[report.broken.reason]}. `}
          {report.verified > 0 && `The ${report.verified.toLocaleString()} events before it verify. `}
          {report.broken.event_id && (
            <>
              Event id <span className="mono">{report.broken.event_id}</span>.
            </>
          )}
        </Banner>
      )}
    </div>
  )
}
