/**
 * The Workspaces table: the charts as text. Each row's dot is its band's
 * colour and shows or hides that band; choosing the row highlights its band.
 * Network and disk columns appear once Fleet reports traffic.
 */

import type { MouseEvent } from 'react'

import { StatusDot, type Status } from '../../../ui/StatusDot'
import { Table, type Column } from '../../../ui/Table'
import { formatMib } from '../live/liveModel'
import type { UsageFigure } from './types'
import { formatCpu, formatRate } from './usageModel'
import type { NowState, WorkspaceRow } from './workspaceRows'

const STATE_DOT: Record<NowState, Status> = { awake: 'live', asleep: 'off', paused: 'attention' }

interface WorkspacesTableProps {
  rows: WorkspaceRow[]
  /** What the charts show: a traffic column only for a figure reported. */
  figures: UsageFigure[]
  hidden: Set<string>
  highlighted: string | null
  onToggle: (row: WorkspaceRow) => void
  onHighlight: (row: WorkspaceRow) => void
}

/** Two figures side by side; each kept whole (its number with its unit), so a narrow cell breaks only between them. */
function pair(avg: string, peak: string): string {
  const whole = (v: string) => v.replace(/ /g, '\u00a0')
  return `${whole(avg)} · ${whole(peak)}`
}

/** Two average rates side by side; a dash for one not reported. */
function flows(a: number | null, b: number | null): string {
  if (a === null && b === null) return '—'
  return pair(a !== null ? formatRate(a) : '—', b !== null ? formatRate(b) : '—')
}

export function WorkspacesTable({ rows, figures, hidden, highlighted, onToggle, onHighlight }: WorkspacesTableProps) {
  const network = figures.includes('network')
  const disk = figures.includes('disk')
  const wide = network || disk
  const stop = (e: MouseEvent, act: () => void) => {
    e.stopPropagation()
    act()
  }
  const columns: Column<WorkspaceRow>[] = [
    {
      key: 'name',
      header: 'Workspace',
      width: wide ? '14%' : '26%',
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
    { key: 'state', header: 'Now', width: wide ? '9%' : '11%', render: (r) => (r.state ? <StatusDot status={STATE_DOT[r.state]}>{r.state}</StatusDot> : <span className="usage-muted">gone</span>) },
    { key: 'node', header: 'Node', width: wide ? '8%' : '12%', render: (r) => r.node_id ?? '—' },
    { key: 'memory-now', header: 'Memory now', width: wide ? '8%' : undefined, render: (r) => (r.memory_now_mib !== null ? formatMib(r.memory_now_mib) : '—') },
    { key: 'memory-range', header: 'Memory avg · peak', width: wide ? '12%' : '17%', render: (r) => (r.range ? pair(formatMib(r.range.memory_mib), formatMib(r.range.memory_mib_peak)) : '—') },
    { key: 'cpu-now', header: 'CPU now', width: wide ? '8%' : undefined, render: (r) => (r.cpu_now_pct !== null ? formatCpu(r.cpu_now_pct) : '—') },
    { key: 'cpu-range', header: 'CPU avg · peak', width: wide ? '12%' : '17%', render: (r) => (r.range ? pair(formatCpu(r.range.cpu_pct), formatCpu(r.range.cpu_pct_peak)) : '—') },
  ]
  if (network) columns.push({ key: 'network-range', header: 'Network avg in · out', width: '14.5%', render: (r) => (r.range ? flows(r.range.network_in, r.range.network_out) : '—') })
  if (disk) columns.push({ key: 'disk-range', header: 'Disk avg read · write', width: '14.5%', render: (r) => (r.range ? flows(r.range.disk_read, r.range.disk_write) : '—') })
  return <Table columns={columns} rows={rows} rowKey={(r) => r.key} label="Workspaces now and over the range" onRowClick={(r) => r.layer && onHighlight(r)} />
}
