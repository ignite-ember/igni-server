import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { InferenceStatus } from '../../types'
import { CardGrid } from '../../ui/CardGrid'
import { DetailSection } from '../../ui/DetailSection'
import { StatusChip } from '../../ui/StatusChip'
import { ConnectionCard } from './ConnectionCard'
import { INFERENCE_STATUS_KEY, nodesOf } from './fleet'
import { teamAiStatus } from './teamAiStatus'

/**
 * "Your team's AI": a status chip and, when it is not working, why — then
 * each connection as a read-only card with its own chip and reason.
 */
export function ModelStatusCard({ canManage }: { canManage: boolean }) {
  const query = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    refetchInterval: 30_000,
  })
  const forbidden = isAxiosError(query.error) && query.error.response?.status === 403
  const nodes = query.data ? nodesOf(query.data) : []

  return (
    <>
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
        {query.isError && !forbidden && <StatusChip status="broken">Could not check: {refusalOf(query.error)}</StatusChip>}
        {query.data && <StatusBody status={query.data} />}
      </DetailSection>
      {nodes.length > 0 && (
        <CardGrid label="Model connections">
          {nodes.map((node) => (
            <ConnectionCard key={node.id} node={node} canManage={false} testing={false} onTest={() => undefined} onRemove={() => undefined} />
          ))}
        </CardGrid>
      )}
    </>
  )
}

function StatusBody({ status }: { status: InferenceStatus }) {
  const s = teamAiStatus(status)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', alignItems: 'flex-start' }}>
      <StatusChip status={s.status}>{s.word}</StatusChip>
      {s.detail && <span className="muted small">{s.detail}</span>}
      {s.models.length > 0 && (
        <span className="faint small">
          {s.models.length === 1 ? 'Model' : 'Models'}: {s.models.join(', ')}
        </span>
      )}
    </div>
  )
}
