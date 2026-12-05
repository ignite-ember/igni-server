/**
 * Activity & compliance › Data requests: what a person asked for, and where
 * each request stands, in the app's page model.
 *
 * "New request" (the page's header action) is a page of its own
 * (NewDataRequestPage) with the three kinds: a person's data export (GDPR
 * Art. 15), erasing a former member's workspace now (Art. 17), and
 * redacting a person from stored records.
 *
 * The list is one card per request, newest first: a state chip, and the
 * card's own action at its top right (download when ready, cancel while
 * pending). Workspace exports and erasures come from the server; a report
 * and a redaction are answered on the spot and not kept on the server, so
 * they are listed for this visit (visitRequests).
 */

import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { ErasureList, ErasureResult, ProducerExport, TeamMemberList, UserMe } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { formatDay, formatExact, formatRelative } from '../../ui/dates'
import { Icon, type IconName } from '../../ui/Icon'
import { Textarea } from '../../ui/inputs'
import { PageEmpty } from '../../ui/PageEmpty'
import { StatusChip } from '../../ui/StatusChip'
import type { Status } from '../../ui/StatusDot'
import { cancelExport, useVisitRequests } from './visitRequests'
import { countOf } from '../../utils/plural'

/** How often the list is read again while a workspace export or erasure is under way. */
const POLL_MS = 5000

/** One card in the list, whatever it came from. */
interface Row {
  key: string
  at: string
  icon: IconName
  name: string
  kind: string
  chip: { status: Status; word: string }
  by: string
  action?: React.ReactNode
  detail?: React.ReactNode
}

function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

function exportChip(state: ProducerExport['state']): Row['chip'] {
  if (state === 'ready') return { status: 'ok', word: 'Ready' }
  if (state === 'failed') return { status: 'broken', word: 'Failed' }
  return { status: 'live', word: 'Preparing' }
}

/** "Redacted from 3 stored events" and "nothing to redact" read differently: the second is often a misspelling. */
function RedactionOutcome({ result }: { result: ErasureResult }) {
  if (result.events_redacted === 0) {
    return (
      <p>
        <strong>Nothing to redact.</strong> No stored payload mentions that address. Check the spelling: this is also what a
        correct request looks like once retention has pruned the payloads.
      </p>
    )
  }
  return (
    <p>
      <strong>Redacted from {countOf(result.events_redacted, 'stored event')}.</strong> Matched on the address and{' '}
      {countOf(result.logins_included, 'known provider login')}.
    </p>
  )
}

/** The Data requests tab; the page's "New request" header action opens NewDataRequestPage. */
export function DataRequestsTab() {
  const [params] = useSearchParams()
  const visit = useVisitRequests()
  const [open, setOpen] = useState<string | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = params.get('org') ?? me.data?.org_id ?? ''
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const exports = useQuery({
    queryKey: ['exports', orgId],
    queryFn: () => client.get<{ exports: ProducerExport[] }>(`/portal/orgs/${orgId}/exports`).then((r) => r.data?.exports ?? []),
    enabled: !!orgId,
    refetchInterval: (q) => ((q.state.data ?? []).some((e) => e.state === 'requested' || e.state === 'handed_out') ? POLL_MS : false),
  })
  const erasures = useQuery({
    queryKey: ['erasures', orgId],
    // The whole list, as Retention and Home keep it under the same key.
    queryFn: () => client.get<ErasureList>(`/portal/orgs/${orgId}/erasures`).then((r) => r.data),
    enabled: !!orgId,
    refetchInterval: (q) => ((q.state.data?.erasures ?? []).some((e) => e.state === 'erasing') ? POLL_MS : false),
  })

  const nameOfUser = (id: string | null) => {
    if (!id) return 'someone'
    if (id === me.data?.user_id) return 'you'
    const m = team.data?.members?.find((p) => p.user_id === id)
    return m?.full_name || m?.email || 'a former admin'
  }
  const formerName = (id: string, incarnation: string) =>
    (erasures.data?.erasures ?? []).find((e) => e.producer.id === id && e.incarnation === incarnation)?.name ??
    (erasures.data?.erasures ?? []).find((e) => e.producer.id === id)?.name ??
    'A former member'

  const download = useMutation({
    mutationFn: async (e: ProducerExport) => {
      const r = await client.get<Blob>(`/portal/orgs/${orgId}/exports/${e.export_id}/download`, { responseType: 'blob' })
      saveFile(r.data, `export-${e.export_id}.zip`)
    },
  })

  const rows: Row[] = [
    ...visit.map((r): Row => {
      const isExport = r.kind === 'export'
      const chip: Row['chip'] =
        r.state === 'working'
          ? { status: 'live', word: 'Collecting' }
          : r.state === 'failed'
            ? { status: 'broken', word: isExport ? 'Failed' : 'Did not run' }
            : r.state === 'cancelled'
              ? { status: 'off', word: 'Cancelled' }
              : { status: 'ok', word: isExport ? 'Ready' : 'Done' }
      const report = r.report ? JSON.stringify(r.report, null, 2) : ''
      return {
        key: r.id,
        at: r.at,
        icon: isExport ? 'download' : 'slash',
        name: r.email,
        kind: isExport ? "Export of a person's data" : 'Redaction from stored records',
        chip,
        by: 'you',
        action:
          r.state === 'working' ? (
            <Button size="sm" onClick={() => cancelExport(r.id)} aria-label={`Cancel the export for ${r.email}`}>
              Cancel
            </Button>
          ) : r.state === 'ready' && isExport ? (
            <Button
              size="sm"
              icon={<Icon name="download" />}
              onClick={() => saveFile(new Blob([report], { type: 'application/json' }), `subject-access-${r.email}.json`)}
              aria-label={`Download the report for ${r.email}`}
            >
              Download
            </Button>
          ) : undefined,
        detail: (
          <>
            {r.error && <p className="card-problem">{r.error}</p>}
            {r.result && <RedactionOutcome result={r.result} />}
            {r.report && (
              <>
                <button type="button" className="link-button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}>
                  {open === r.id ? 'Hide the report' : 'Show the report'}
                </button>
                {open === r.id && <Textarea readOnly mono rows={18} value={report} aria-label={`Report for ${r.email}`} />}
              </>
            )}
          </>
        ),
      }
    }),
    ...(exports.data ?? []).map((e): Row => ({
      key: `export:${e.export_id}`,
      at: e.requested_at,
      icon: 'box',
      name: formerName(e.producer.id, e.incarnation),
      kind: "Export of a former member's workspace",
      chip: exportChip(e.state),
      by: nameOfUser(e.requested_by_user_id),
      action:
        e.state === 'ready' ? (
          <Button
            size="sm"
            icon={<Icon name="download" />}
            busy={download.isPending && download.variables?.export_id === e.export_id}
            onClick={() => download.mutate(e)}
            aria-label={`Download the export for ${formerName(e.producer.id, e.incarnation)}`}
          >
            Download
          </Button>
        ) : undefined,
      detail: (
        <>
          {e.error && <p className="card-problem">{e.error}</p>}
          {e.state === 'ready' && e.expires_at && <p>Kept until {formatDay(e.expires_at)}.</p>}
        </>
      ),
    })),
    ...(erasures.data?.erasures ?? [])
      .filter((e) => e.discarded_at && e.producer.kind === 'person')
      .map((e): Row => ({
        key: `erase:${e.producer.id}:${e.incarnation}`,
        at: e.discarded_at!,
        icon: 'trash',
        name: e.name ?? 'A former member',
        kind: "Erasure of a former member's workspace",
        chip: e.state === 'erased' ? { status: 'ok', word: 'Erased' } : e.state === 'held' ? { status: 'attention', word: 'On hold' } : { status: 'live', word: 'Erasing' },
        by: nameOfUser(e.discarded_by_user_id),
      })),
  ].sort((a, b) => b.at.localeCompare(a.at))

  const loaded = exports.isFetched || erasures.isFetched || !orgId

  return (
    <div className="form-stack">
      {download.isError && <Banner title="Could not download the export">{refusalOf(download.error)}</Banner>}

      {rows.length === 0 ? (
        loaded && (
          <PageEmpty
            icon="scale"
            title="No data requests"
            hint="When someone asks for their data, or to be removed, start it with New request. Each request is listed here with where it stands."
          />
        )
      ) : (
        <div className="request-list" role="list" aria-label="Data requests">
          {rows.map((r) => (
            <Card
              key={r.key}
              name={r.name}
              tile={<Icon name={r.icon} />}
              description={r.kind}
              actions={r.action}
              chips={<StatusChip status={r.chip.status}>{r.chip.word}</StatusChip>}
              meta={[
                `Asked by ${r.by}`,
                <span key="t" title={formatExact(r.at)}>
                  {formatRelative(r.at)}
                </span>,
              ]}
              extra={r.detail}
            />
          ))}
        </div>
      )}

      {rows.length > 0 && (
        <p className="help-line">
          A report and a redaction are answered on the spot and not kept on the server: download a report before you leave
          this page. Every request is also in the Activity tab, with who made it.
        </p>
      )}

    </div>
  )
}
