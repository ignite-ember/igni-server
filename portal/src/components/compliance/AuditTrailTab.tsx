import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AuditEventPage, AuditOutcome } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { formatExact, formatRelative } from '../../ui/dates'
import { Field } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { Select, TextInput } from '../../ui/inputs'
import { PageEmpty } from '../../ui/PageEmpty'
import { PageLoading } from '../../ui/PageShell'
import { Feed, type FeedItem } from '../../ui/Feed'
import type { IconName } from '../../ui/Icon'
import { auditSentence, RESULT_WORD } from './auditSentence'

const RESULT_ICON: Record<AuditOutcome, IconName> = { success: 'check', denied: 'lock', error: 'alert' }
const RESULT_HUE: Record<AuditOutcome, string> = { success: 'var(--notify-hue-done)', denied: 'var(--warning)', error: 'var(--danger)' }

/** Every change an admin made, newest first, as a day-grouped feed of sentences; a row opens to the raw request. */
export function AuditTrailTab() {
  const [outcome, setOutcome] = useState<AuditOutcome | ''>('')
  const [targetId, setTargetId] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  // Keyset pagination: the server hands out only the next cursor, so a stack of them is what makes Newer work.
  const [cursors, setCursors] = useState<string[]>([])
  const before = cursors[cursors.length - 1]

  const query = useQuery({
    queryKey: ['audit-events', outcome, targetId, before],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams({ limit: '50' })
      if (outcome) params.set('outcome', outcome)
      if (targetId) params.set('target_id', targetId)
      if (before) params.set('before', before)
      return client.get<AuditEventPage>(`/portal/audit-events?${params}`).then((r) => r.data)
    },
  })

  // A cursor from one filtered view means nothing in another: any filter change starts from the newest page.
  const resetTo = (change: () => void) => {
    setCursors([])
    change()
  }

  const items: FeedItem[] = (query.data?.events ?? []).map((e) => ({
    id: e.id,
    at: e.occurred_at,
    badge: <Icon name={RESULT_ICON[e.outcome]} size={14} />,
    hue: RESULT_HUE[e.outcome],
    title: auditSentence(e),
    meta: [
      <span key="r" className="ncard-category">
        {RESULT_WORD[e.outcome]}
      </span>,
      <span key="t" title={formatExact(e.occurred_at)}>
        {formatRelative(e.occurred_at)}
      </span>,
      e.target_id ? (
        <button
          key="id"
          type="button"
          className="link-button tiny mono"
          title={`Show only actions on ${e.target_id}`}
          onClick={() => resetTo(() => setTargetId(e.target_id!))}
        >
          {e.target_id}
        </button>
      ) : null,
    ].filter(Boolean),
    detail: (
      <dl className="facts small">
        <dt>Request</dt>
        <dd className="mono">
          {e.method} {e.route}
        </dd>
        <dt>Status</dt>
        <dd>{e.status_code}</dd>
        <dt>From</dt>
        <dd className="mono">{e.client_host ?? '—'}</dd>
        <dt>Exact time</dt>
        <dd>{formatExact(e.occurred_at)}</dd>
      </dl>
    ),
  }))

  return (
    <div className="form-stack">
      <p className="help-line">Every change an admin made, newest first. Check Refused weekly.</p>

      <div className="filter-row">
        <Field label="Result">
          <Select value={outcome} onChange={(e) => resetTo(() => setOutcome(e.target.value as AuditOutcome | ''))}>
            <option value="">Any</option>
            <option value="success">Allowed</option>
            <option value="denied">Refused</option>
            <option value="error">Failed</option>
          </Select>
        </Field>
        <Field label="Target id">
          <TextInput value={targetId} placeholder="Anything acted on" onChange={(e) => resetTo(() => setTargetId(e.target.value))} />
        </Field>
        <Button
          icon={<Icon name="download" />}
          onClick={() => {
            // A plain navigation, so the browser streams a large export to disk.
            window.location.href = '/v1/portal/audit-events/export'
          }}
        >
          Export JSON Lines
        </Button>
      </div>

      {query.isError && <Banner title="Could not read the audit trail">{refusalOf(query.error)}</Banner>}

      {query.isLoading ? (
        <PageLoading />
      ) : query.data?.events.length === 0 ? (
        <PageEmpty
          icon="search"
          title="Nothing matches"
          hint="On a new server that is expected: the trail starts when someone makes a change."
        />
      ) : (
        <Feed label="Activity" items={items} open={open} onToggle={(id) => setOpen(open === id ? null : id)} />
      )}

      {(cursors.length > 0 || query.data?.next_before) && (
        <nav className="pagination" aria-label="Pages">
          {cursors.length > 0 && (
            <Button size="sm" onClick={() => setCursors((c) => c.slice(0, -1))}>
              Newer
            </Button>
          )}
          <Button
            size="sm"
            disabled={!query.data?.next_before}
            onClick={() => setCursors((c) => (query.data?.next_before ? [...c, query.data.next_before] : c))}
          >
            Older
          </Button>
        </nav>
      )}
    </div>
  )
}
