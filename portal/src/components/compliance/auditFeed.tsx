/**
 * An audit event as a feed row, the same on Home and on Activity: the
 * sentence, then when. An allowed action is the normal case and is said
 * quietly; only Refused and Failed get a hued badge and a chip.
 */

import type { ReactNode } from 'react'

import type { AuditEvent, AuditOutcome } from '../../types'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import type { FeedItem } from '../../ui/Feed'
import { Icon, type IconName } from '../../ui/Icon'
import { auditSentence, type GroupNames, type PeopleNames, RESULT_WORD } from './auditSentence'

const RESULT_ICON: Record<AuditOutcome, IconName> = { success: 'check', denied: 'lock', error: 'alert' }
const RESULT_HUE: Record<AuditOutcome, string> = { success: 'var(--notify-hue-done)', denied: 'var(--warning)', error: 'var(--danger)' }

interface Extra {
  /** How many times in a row it happened, folded into one row. */
  times?: number
  /** More meta after the time (Activity's target filter). */
  meta?: ReactNode[]
  detail?: ReactNode
  /** Groups' names, for a move into or out of a group. */
  groups?: GroupNames
}

export function auditFeedItem(e: AuditEvent, names: PeopleNames, { times = 1, meta = [], detail, groups }: Extra = {}): FeedItem {
  const sentence = auditSentence(e, names, groups)
  const allowed = e.outcome === 'success'
  return {
    id: e.id,
    at: e.occurred_at,
    quiet: allowed,
    badge: <Icon name={RESULT_ICON[e.outcome]} size={14} />,
    hue: allowed ? undefined : RESULT_HUE[e.outcome],
    title: times > 1 ? `${sentence} · ${times} times` : sentence,
    meta: [
      allowed ? null : (
        <Chip key="r" tone={e.outcome === 'error' ? 'danger' : 'attention'}>
          {RESULT_WORD[e.outcome]}
        </Chip>
      ),
      <span key="t" title={formatExact(e.occurred_at)}>
        {formatRelative(e.occurred_at)}
      </span>,
      ...meta,
    ].filter(Boolean),
    detail,
  }
}
