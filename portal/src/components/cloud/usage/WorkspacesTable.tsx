/**
 * The Workspaces table: the charts as text. Each row's dot is its band's
 * colour and shows or hides that band; choosing the row highlights its band.
 * Network and disk columns appear once Fleet reports traffic. A workspace
 * the organisation holds awake says so until when, and the row can set or
 * clear that window.
 */

import { useState, type MouseEvent } from 'react'

import { Button } from '../../../ui/Button'
import { Icon } from '../../../ui/Icon'
import { Menu, type MenuEntry } from '../../../ui/Menu'
import { StatusDot, type Status } from '../../../ui/StatusDot'
import { Table, type Column } from '../../../ui/Table'
import { formatMib } from '../live/liveModel'
import { formatUntil, holdDurations, keepAwakeKind } from '../keepawake/keepAwakeModel'
import type { KeepAwakeView } from '../keepawake/types'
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
  /** The windows the organisation holds awake, and the operator's own hold and clear. */
  keepAwake?: KeepAwakeView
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

export function WorkspacesTable({ rows, figures, hidden, highlighted, onToggle, onHighlight, keepAwake }: WorkspacesTableProps) {
  const network = figures.includes('network')
  const disk = figures.includes('disk')
  const wide = network || disk
  const [refusal, setRefusal] = useState<{ key: string; message: string } | null>(null)
  const stop = (e: MouseEvent, act: () => void) => {
    e.stopPropagation()
    act()
  }
  /** The window a row's workspace holds, if it holds one. */
  const windowOf = (r: WorkspaceRow) => {
    const kind = keepAwakeKind(r.kind)
    return kind ? keepAwake?.held(kind, r.producer_id) : undefined
  }
  /** Whether any row can be held awake at all: only an app's or a space's workspace is. */
  const holdable = rows.some((r) => keepAwakeKind(r.kind) !== null)
  const menuFor = (r: WorkspaceRow): MenuEntry[] => {
    const kind = keepAwakeKind(r.kind)
    if (!kind || !keepAwake) return []
    const items: MenuEntry[] = holdDurations(keepAwake.maxSeconds).map((d) => ({
      label: `Hold awake for ${d.label}`,
      icon: 'clockSync',
      onSelect: () => {
        setRefusal(null)
        keepAwake
          .hold({ kind, id: r.producer_id, name: r.name, seconds: d.seconds })
          .catch((e: unknown) => setRefusal({ key: r.key, message: e instanceof Error ? e.message : 'That did not work. Try again.' }))
      },
    }))
    if (windowOf(r)) {
      items.push({ kind: 'divider' })
      items.push({
        label: 'Clear the hold',
        icon: 'lock',
        onSelect: () => {
          setRefusal(null)
          keepAwake
            .release({ kind, id: r.producer_id, name: r.name })
            .catch((e: unknown) => setRefusal({ key: r.key, message: e instanceof Error ? e.message : 'That did not work. Try again.' }))
        },
      })
    }
    return items
  }
  const columns: Column<WorkspaceRow>[] = [
    {
      key: 'name',
      header: 'Workspace',
      width: wide ? '12%' : '22%',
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
    {
      key: 'state',
      header: 'Now',
      width: wide ? '8%' : '9%',
      render: (r) => (r.state ? <StatusDot status={STATE_DOT[r.state]}>{r.state}</StatusDot> : <span className="usage-muted">{r.held ? 'held' : 'gone'}</span>),
    },
    ...(holdable
      ? [
          {
            key: 'held-until',
            header: 'Held awake until',
            width: wide ? '11%' : '12%',
            render: (r: WorkspaceRow) => {
              const w = windowOf(r)
              return w ? formatUntil(w.keep_awake_until) : <span className="usage-muted">—</span>
            },
          } satisfies Column<WorkspaceRow>,
        ]
      : []),
    { key: 'node', header: 'Node', width: wide ? '6%' : '8%', render: (r) => r.node_id ?? '—' },
    { key: 'memory-now', header: 'Memory now', width: wide ? '6%' : undefined, render: (r) => (r.memory_now_mib !== null ? formatMib(r.memory_now_mib) : '—') },
    { key: 'memory-range', header: 'Memory avg · peak', width: wide ? '9%' : '13%', render: (r) => (r.range ? pair(formatMib(r.range.memory_mib), formatMib(r.range.memory_mib_peak)) : '—') },
    { key: 'cpu-now', header: 'CPU now', width: wide ? '6%' : undefined, render: (r) => (r.cpu_now_pct !== null ? formatCpu(r.cpu_now_pct) : '—') },
    { key: 'cpu-range', header: 'CPU avg · peak', width: wide ? '9%' : '13%', render: (r) => (r.range ? pair(formatCpu(r.range.cpu_pct), formatCpu(r.range.cpu_pct_peak)) : '—') },
  ]
  if (network) columns.push({ key: 'network-range', header: 'Network avg in · out', width: '13%', render: (r) => (r.range ? flows(r.range.network_in, r.range.network_out) : '—') })
  if (disk) columns.push({ key: 'disk-range', header: 'Disk avg read · write', width: '13%', render: (r) => (r.range ? flows(r.range.disk_read, r.range.disk_write) : '—') })
  if (holdable) {
    columns.push({
      key: 'keep-awake',
      header: <span className="ui-visually-hidden">Keep awake</span>,
      width: '6%',
      actions: true,
      render: (r) => {
        const items = menuFor(r)
        if (items.length === 0) return null
        return (
          <Menu
            label={`Keep awake for ${r.name}`}
            items={items}
            trigger={(props) => (
              <Button
                {...props}
                variant="icon"
                size="sm"
                label={`Keep awake for ${r.name}`}
                icon={<Icon name="clockSync" />}
                onClick={(e) => {
                  e.stopPropagation()
                  props.onClick()
                }}
              />
            )}
          />
        )
      },
    })
  }
  return (
    <Table
      columns={columns}
      rows={rows}
      rowKey={(r) => r.key}
      label="Workspaces now and over the range"
      onRowClick={(r) => r.layer && onHighlight(r)}
      expanded={(r) => (refusal && refusal.key === r.key ? <p className="ui-error" role="alert">{refusal.message}</p> : null)}
    />
  )
}
