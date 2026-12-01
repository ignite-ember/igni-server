import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import type { InferenceStatus } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { StatusDot } from '../../ui/StatusDot'
import { INFERENCE_STATUS_KEY } from './fleet'
import { teamAiStatus } from './teamAiStatus'

/** "Your team's AI": a dot, a word and, when it is not working, why. Read-only. */
export function ModelStatusCard({ canManage }: { canManage: boolean }) {
  const query = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    refetchInterval: 30_000,
  })
  const forbidden = isAxiosError(query.error) && query.error.response?.status === 403

  return (
    <DetailSection
      title="Your team's AI"
      actions={canManage ? <Link className="text-link small" to="/inference">Manage connections</Link> : undefined}
    >
      {query.isPending && <span className="muted small">Checking…</span>}
      {forbidden && (
        <p className="muted small" style={{ margin: 0 }}>
          Only admins can see whether the model is answering. Ask an admin if igni stops replying.
        </p>
      )}
      {query.isError && !forbidden && (
        <StatusDot status="broken">Could not check: {query.error.message}</StatusDot>
      )}
      {query.data && <StatusBody status={query.data} />}
    </DetailSection>
  )
}

function StatusBody({ status }: { status: InferenceStatus }) {
  const s = teamAiStatus(status)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
      <StatusDot status={s.status}>{s.word}</StatusDot>
      {s.detail && <span className="muted small">{s.detail}</span>}
      {s.models.length > 0 && (
        <span className="faint small">
          {s.models.length === 1 ? 'Model' : 'Models'}: {s.models.join(', ')}
        </span>
      )}
    </div>
  )
}
