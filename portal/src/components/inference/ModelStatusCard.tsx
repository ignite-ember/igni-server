import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { InferenceStatus, NodeStatus, UserMe } from '../../types'
import { CardGrid } from '../../ui/CardGrid'
import { DetailSection } from '../../ui/DetailSection'
import { StatusChip } from '../../ui/StatusChip'
import { ConnectionCard } from './ConnectionCard'
import { INFERENCE_STATUS_KEY, nodesOf } from './fleet'
import { managesConnection, scopeOf, SCOPE_WORD } from './scope'
import { teamAiStatus } from './teamAiStatus'
import { useConnectionActions } from './useConnectionActions'

/**
 * "Your team's AI": a status chip and, when it is not working, why — then
 * each connection as a card with its own chip and reason.
 *
 * With *scoped* (a server that knows organisations' own connections), each
 * card says whose it is — the organisation's own first — and the ones *me*
 * may manage get test, edit and remove. Otherwise every card is read-only.
 */
export function ModelStatusCard({ canManage, me, scoped = false }: { canManage: boolean; me?: UserMe; scoped?: boolean }) {
  const query = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    refetchInterval: 30_000,
  })
  const forbidden = isAxiosError(query.error) && query.error.response?.status === 403
  const nodes = query.data ? ordered(nodesOf(query.data), scoped) : []
  const actions = useConnectionActions()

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
            <ConnectionCard
              key={node.id}
              node={node}
              canManage={scoped && managesConnection(node, me)}
              scopeLabel={scoped && node.scope !== undefined ? SCOPE_WORD[scopeOf(node)] : undefined}
              testing={actions.testing === node.id}
              onTest={() => void actions.test(node)}
              onRemove={() => actions.askToRemove(node)}
            />
          ))}
        </CardGrid>
      )}
      {actions.dialog}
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

/** The organisation's own connections first when scoped; otherwise as given. */
function ordered(nodes: NodeStatus[], scoped: boolean): NodeStatus[] {
  if (!scoped) return nodes
  return [...nodes.filter((n) => scopeOf(n) === 'organization'), ...nodes.filter((n) => scopeOf(n) === 'shared')]
}
