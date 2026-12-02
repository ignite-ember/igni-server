/**
 * Activity & compliance › Data requests: what a person asked for, and where
 * each request stands, in the app's page model.
 *
 * "New request" (the page's header action) opens a dialog with the three
 * kinds: a person's data export (GDPR Art. 15), erasing a former member's
 * workspace now (Art. 17), and redacting a person from stored records.
 * The erasure and the redaction cannot be undone, so each asks first and
 * names who is affected; the redaction also wants the address typed again.
 *
 * The list is one card per request, newest first: a state chip, and the
 * card's own action at its top right (download when ready, cancel while
 * pending). Workspace exports and erasures come from the server; a report
 * and a redaction are answered on the spot and not kept on the server, so
 * they are listed for this visit.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { Erasure, ErasureList, ErasureResult, ProducerExport, SubjectAccessReport, TeamMemberList, UserMe } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatDay, formatExact, formatRelative } from '../../ui/dates'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Icon, type IconName } from '../../ui/Icon'
import { Select, Textarea, TextInput } from '../../ui/inputs'
import { PageEmpty } from '../../ui/PageEmpty'
import { RadioCards } from '../../ui/RadioCards'
import { StatusChip } from '../../ui/StatusChip'
import type { Status } from '../../ui/StatusDot'
import { useToast } from '../../ui/useToast'
import { countOf } from '../../utils/plural'

/** How often the list is read again while a workspace export or erasure is under way. */
const POLL_MS = 5000

export type RequestKind = 'export' | 'erase' | 'redact'

const KIND_OPTIONS: { value: RequestKind; title: string; description: string }[] = [
  {
    value: 'export',
    title: "Export a person's data",
    description:
      'Everything this server holds about one address, as one document, with the context GDPR Article 15 asks for. Ready in moments, to download here.',
  },
  {
    value: 'erase',
    title: "Erase a former member's workspace",
    description:
      'Deletes a former member’s cloud workspace now, instead of at the end of the retention period: files, memory and saved states. GDPR Article 17. Cannot be undone.',
  },
  {
    value: 'redact',
    title: 'Redact a person from stored records',
    description:
      'Removes one address, the name beside it and their provider logins from the raw provider payloads igni keeps. Everyone else in the same events stays. Cannot be undone.',
  },
]

/** A report or a redaction asked for on this visit. */
interface VisitRequest {
  id: string
  kind: 'export' | 'redact'
  email: string
  at: string
  state: 'working' | 'ready' | 'failed' | 'cancelled'
  report?: SubjectAccessReport
  result?: ErasureResult
  error?: string
}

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

function NewRequestDialog({
  initialKind,
  erasable,
  onClose,
  onExport,
  onErase,
  onRedact,
}: {
  initialKind: RequestKind
  erasable: Erasure[]
  onClose: () => void
  onExport: (email: string) => void
  onErase: (row: Erasure) => void
  onRedact: (email: string) => void
}) {
  const [kind, setKind] = useState<RequestKind>(initialKind)
  const [email, setEmail] = useState('')
  const [who, setWho] = useState('')
  const [problem, setProblem] = useState<string | null>(null)

  const submit = () => {
    if (kind === 'erase') {
      const row = erasable.find((e) => `${e.producer.id}:${e.incarnation}` === who)
      if (!row) return setProblem('Choose whose workspace.')
      return onErase(row)
    }
    const address = email.trim()
    if (!address) return setProblem('Enter the address the request is about.')
    if (kind === 'export') onExport(address)
    else onRedact(address)
  }

  return (
    <Dialog
      title="New data request"
      onClose={onClose}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={kind === 'erase' && erasable.length === 0}>
            {kind === 'export' ? 'Produce report' : 'Continue'}
          </Button>
        </>
      }
    >
      <RadioCards
        legend="What the person asked for"
        value={kind}
        options={KIND_OPTIONS}
        onChange={(next) => {
          setKind(next)
          setProblem(null)
        }}
      />
      {kind === 'erase' ? (
        erasable.length === 0 ? (
          <p className="help-line" data-testid="nothing-to-erase">
            No former member’s workspace is waiting to be deleted. When someone leaves, theirs is kept for the retention
            period and can be erased early from here.
          </p>
        ) : (
          <Field label="Whose workspace" error={problem}>
            <Select
              value={who}
              onChange={(e) => {
                setWho(e.target.value)
                setProblem(null)
              }}
            >
              <option value="">Choose…</option>
              {erasable.map((e) => (
                <option key={`${e.producer.id}:${e.incarnation}`} value={`${e.producer.id}:${e.incarnation}`}>
                  {e.name ?? e.producer.id}
                </option>
              ))}
            </Select>
          </Field>
        )
      ) : (
        <Field
          label="Email address"
          hint={kind === 'export' ? 'They may have no account here; the report is keyed on the address.' : 'You type it again before anything is changed.'}
          error={problem}
        >
          <TextInput
            type="email"
            value={email}
            placeholder="person@example.com"
            onChange={(e) => {
              setEmail(e.target.value)
              setProblem(null)
            }}
          />
        </Field>
      )}
    </Dialog>
  )
}

/** The Data requests tab; the page's "New request" header action opens its dialog through `creating`. */
export function DataRequestsTab({ creating, onCreatingChange }: { creating: boolean; onCreatingChange: (open: boolean) => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const [visit, setVisit] = useState<VisitRequest[]>([])
  const [confirm, setConfirm] = useState<{ kind: 'erase'; row: Erasure } | { kind: 'redact'; email: string } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const aborts = useRef(new Map<string, AbortController>())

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
    queryFn: () => client.get<ErasureList>(`/portal/orgs/${orgId}/erasures`).then((r) => r.data?.erasures ?? []),
    enabled: !!orgId,
    refetchInterval: (q) => ((q.state.data ?? []).some((e) => e.state === 'erasing') ? POLL_MS : false),
  })

  const nameOfUser = (id: string | null) => {
    if (!id) return 'someone'
    if (id === me.data?.user_id) return 'you'
    const m = team.data?.members?.find((p) => p.user_id === id)
    return m?.full_name || m?.email || 'a former admin'
  }
  const formerName = (id: string, incarnation: string) =>
    (erasures.data ?? []).find((e) => e.producer.id === id && e.incarnation === incarnation)?.name ??
    (erasures.data ?? []).find((e) => e.producer.id === id)?.name ??
    'A former member'

  const update = (id: string, change: Partial<VisitRequest>) => setVisit((all) => all.map((r) => (r.id === id ? { ...r, ...change } : r)))

  function startExport(email: string) {
    const id = crypto.randomUUID()
    const controller = new AbortController()
    aborts.current.set(id, controller)
    setVisit((all) => [{ id, kind: 'export', email, at: new Date().toISOString(), state: 'working' }, ...all])
    onCreatingChange(false)
    client
      .post<SubjectAccessReport>('/portal/subject-access', { email }, { signal: controller.signal })
      .then((r) => update(id, { state: 'ready', report: r.data }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        update(id, { state: 'failed', error: refusalOf(error) })
      })
      .finally(() => aborts.current.delete(id))
  }

  function cancelExport(id: string) {
    aborts.current.get(id)?.abort()
    update(id, { state: 'cancelled' })
  }

  const redact = useMutation({
    mutationFn: (email: string) => client.post<ErasureResult>('/portal/erasure', { email }).then((r) => r.data),
    onSuccess: (result, email) => {
      setVisit((all) => [{ id: crypto.randomUUID(), kind: 'redact', email, at: new Date().toISOString(), state: 'ready', result }, ...all])
      setConfirm(null)
      toast({ title: 'Redacted', body: `${email} is out of the stored provider payloads.` })
    },
  })
  const erase = useMutation({
    mutationFn: (row: Erasure) => client.post(`/portal/orgs/${orgId}/members/${row.producer.id}/discard`, { incarnation: row.incarnation }),
    onSuccess: (_data, row) => {
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      setConfirm(null)
      toast({ title: 'Erasing now', body: `${row.name ?? 'Their'} workspace is being deleted in the background.` })
    },
  })

  const download = useMutation({
    mutationFn: async (e: ProducerExport) => {
      const r = await client.get<Blob>(`/portal/orgs/${orgId}/exports/${e.export_id}/download`, { responseType: 'blob' })
      saveFile(r.data, `export-${e.export_id}.zip`)
    },
  })

  const erasable = (erasures.data ?? []).filter((e) => e.producer.kind === 'person' && e.state === 'scheduled')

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
    ...(erasures.data ?? [])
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

      {creating && (
        <NewRequestDialog
          initialKind={params.get('kind') === 'redact' ? 'redact' : params.get('kind') === 'erase' ? 'erase' : 'export'}
          erasable={erasable}
          onClose={() => onCreatingChange(false)}
          onExport={startExport}
          onErase={(row) => {
            onCreatingChange(false)
            setConfirm({ kind: 'erase', row })
          }}
          onRedact={(email) => {
            onCreatingChange(false)
            setConfirm({ kind: 'redact', email })
          }}
        />
      )}

      {confirm?.kind === 'erase' && (
        <ConfirmDialog
          danger
          title={`Erase ${confirm.row.name ?? 'this former member'}'s workspace now?`}
          confirmLabel="Erase now"
          busy={erase.isPending}
          error={erase.isError ? refusalOf(erase.error) : undefined}
          onCancel={() => setConfirm(null)}
          onConfirm={() => erase.mutate(confirm.row)}
          consequence={
            <>
              <p>
                Everything in {confirm.row.name ?? 'their'} cloud workspace (files, memory and saved states) is deleted in
                the background, instead of on {confirm.row.erase_at ? formatDay(confirm.row.erase_at) : 'its date'}. It cannot be recovered.
              </p>
              {confirm.row.exports > 0 && (
                <p>
                  <strong>An export of their data is pending or ready; erasing now ends the chance to take another.</strong>
                </p>
              )}
            </>
          }
        />
      )}

      {confirm?.kind === 'redact' && (
        <ConfirmDialog
          danger
          title={`Redact ${confirm.email} from stored records?`}
          confirmLabel="Redact"
          typeToConfirm={confirm.email}
          busy={redact.isPending}
          error={redact.isError ? refusalOf(redact.error) : undefined}
          onCancel={() => {
            redact.reset()
            setConfirm(null)
          }}
          onConfirm={() => redact.mutate(confirm.email)}
          consequence={
            <p>
              {confirm.email}, the name stored beside it and their known provider logins are removed from every raw provider
              payload igni keeps. Everyone else in the same events stays. This rewrites stored data and cannot be undone. A
              misspelt address redacts nobody and still reports success.
            </p>
          }
        />
      )}
    </div>
  )
}
