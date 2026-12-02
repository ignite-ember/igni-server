/** A plain table that never grows wider than its column: fixed layout, truncating cells. */

import { Fragment, type ReactNode } from 'react'

export interface Column<T> {
  key: string
  header: ReactNode
  /** CSS width, e.g. "30%" or "120px". */
  width?: string
  render: (row: T) => ReactNode
  /** Right-aligned and never truncated (row actions). */
  actions?: boolean
}

interface TableProps<T> {
  columns: Column<T>[]
  rows: T[]
  rowKey: (row: T) => string
  label: string
  onRowClick?: (row: T) => void
  /** A row expanded beneath its row, when it returns something. */
  expanded?: (row: T) => ReactNode
}

export function Table<T>({ columns, rows, rowKey, label, onRowClick, expanded }: TableProps<T>) {
  return (
    <div className="table-wrap">
      <table className="ui-table table" aria-label={label}>
        <colgroup>
          {columns.map((c) => (
            <col key={c.key} style={c.width ? { width: c.width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={c.actions ? 'cell-actions' : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = rowKey(row)
            const more = expanded?.(row)
            return (
              <Fragment key={key}>
                <tr data-clickable={onRowClick ? 'true' : undefined} onClick={onRowClick ? () => onRowClick(row) : undefined}>
                  {columns.map((c) => (
                    <td key={c.key} className={c.actions ? 'cell-actions' : undefined}>
                      {c.render(row)}
                    </td>
                  ))}
                </tr>
                {more && (
                  <tr className="table-expanded">
                    <td colSpan={columns.length}>{more}</td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
