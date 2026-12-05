/**
 * The Workspaces table: the charts as text. Each row's dot is its band's
 * colour and shows or hides that band; choosing the row highlights its band.
 */

import type { MouseEvent } from 'react'

import { StatusDot, type Status } from '../../../ui/StatusDot'
import { Table, type Column } from '../../../ui/Table'
import { formatMib } from '../live/liveModel'
import { formatCpu } from './usageModel'
import type { NowState, WorkspaceRow } from './workspaceRows'

const STATE_DOT: Record<NowState, Status> = { awake: 'live', asleep: 'off', paused: 'attention' }

interface WorkspacesTableProps {
  rows: WorkspaceRow[]
  hidden: Set<string>
  highlighted: string | null
  onToggle: (row: WorkspaceRow) => void
  onHighlight: (row: WorkspaceRow) => void
}

function pair(avg: string, peak: string): string {
  return `${avg} · ${peak}`
}

export function WorkspacesTable({ rows, hidden, highlighted, onToggle, onHighlight }: WorkspacesTableProps) {
  const stop = (e: MouseEvent, act: () => void) => {
    e.stopPropagation()
    act()
  }
  const columns: Column<WorkspaceRow>[] = [
    {
      key: 'name',
      header: 'Workspace',
      width: '26%',
      render: (r) => (
        <span className="usage-consumer">
          {r.color ? (
            <button
              type="button"
              className="usage-dot-toggle"
              aria-pressed={!hidden.has(r.key)}
              aria-label={`Show ${r.name} on the charts`}
              onClick={(e) => stop(e, () => onToggle(r))}
            >
              <span className="usage-swatch" style={{ background: r.color }} aria-hidden="true" />
            </button>
          ) : (
            <span className="usage-dot-toggle" aria-hidden="true" />
          )}
          <button type="button" className="usage-row-name" aria-pressed={highlighted === r.key} disabled={!r.layer} onClick={(e) => stop(e, () => onHighlight(r))}>
            {r.name}
          </button>
        </span>
      ),
    },
    { key: 'state', header: 'Now', width: '11%', render: (r) => (r.state ? <StatusDot status={STATE_DOT[r.state]}>{r.state}</StatusDot> : <span className="usage-muted">gone</span>) },
    { key: 'node', header: 'Node', width: '12%', render: (r) => r.node_id ?? '—' },
    { key: 'memory-now', header: 'Memory now', render: (r) => (r.memory_now_mib !== null ? formatMib(r.memory_now_mib) : '—') },
    { key: 'memory-range', header: 'Memory avg · peak', width: '17%', render: (r) => (r.range ? pair(formatMib(r.range.memory_mib), formatMib(r.range.memory_mib_peak)) : '—') },
    { key: 'cpu-now', header: 'CPU now', render: (r) => (r.cpu_now_pct !== null ? formatCpu(r.cpu_now_pct) : '—') },
    { key: 'cpu-range', header: 'CPU avg · peak', width: '17%', render: (r) => (r.range ? pair(formatCpu(r.range.cpu_pct), formatCpu(r.range.cpu_pct_peak)) : '—') },
  ]
  return <Table columns={columns} rows={rows} rowKey={(r) => r.key} label="Workspaces now and over the range" onRowClick={(r) => r.layer && onHighlight(r)} />
}
