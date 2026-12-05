import { Link } from 'react-router-dom'

import type { NodeStatus } from '../../types'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { StatusChip } from '../../ui/StatusChip'
import { CONNECTION_STATE, problemOf, SOURCE_WORD } from './display'
import { connectionName, connectionPath } from './fleet'
import { isCloud, KINDS } from './kinds'

/**
 * One model connection: its state as a chip and, when it fails, why on the
 * card. Test and edit are the card's icons; the name opens its page.
 */
export function ConnectionCard({
  node,
  canManage,
  scopeLabel,
  openable = true,
  href,
  testing,
  onTest,
  onRemove,
}: {
  node: NodeStatus
  /** May test, edit and remove it: a super admin any, an organisation admin its own organisation's. */
  canManage: boolean
  /** Whose it is, as a chip: "Shared", "This organisation", or the owning organisation's name. */
  scopeLabel?: string
  /** False: its page is not the viewer's to open here (another organisation's, on the server overview). */
  openable?: boolean
  /** Where its name leads instead of its own page: another organisation's view of it. */
  href?: string
  testing: boolean
  onTest: () => void
  onRemove: () => void
}) {
  const state = CONNECTION_STATE[node.health.state]
  const editable = node.source === 'pinned'
  const name = connectionName(node)
  return (
    <Card
      name={name}
      to={openable ? (href ?? connectionPath(node.id)) : undefined}
      tile={<Icon name="plug" />}
      description={node.models.length === 1 ? node.models[0] : node.models.join(', ')}
      problem={problemOf(node)}
      chips={
        <>
          <StatusChip status={state.status}>{state.word}</StatusChip>
          {node.drain && <Chip tone="faint">Not serving</Chip>}
          {node.metrics?.waiting ? <Chip tone="attention">{node.metrics.waiting} queued</Chip> : null}
          <Chip>{isCloud(node.kind) ? KINDS[node.kind].label : 'Own server'}</Chip>
          {scopeLabel && <Chip tone="faint">{scopeLabel}</Chip>}
        </>
      }
      meta={[
        `${node.in_flight} of ${node.max_concurrent} busy`,
        node.health.latency_ms != null && node.health.state === 'healthy' ? `${Math.round(node.health.latency_ms)} ms` : null,
        SOURCE_WORD[node.source],
      ]}
      actions={
        canManage && (
          <>
            <Button variant="icon" size="sm" label={`Test ${name}`} icon={<Icon name="play" />} busy={testing} onClick={onTest} />
            {editable && (
              <>
                <Link className="button button--icon button--sm" to={connectionPath(node.id)} aria-label={`Edit ${name}`} title={`Edit ${name}`}>
                  <Icon name="pencil" />
                </Link>
                <Button variant="icon" size="sm" label={`Remove ${name}`} icon={<Icon name="trash" />} onClick={onRemove} />
              </>
            )}
          </>
        )
      }
    />
  )
}
