/** The host names a profile lets its workspaces reach, as rows an admin edits, and the rules the server checks. */

import type { EgressHost } from '../../types'

/** One row as edited: a host name and its ports, each added on its own (none: every port). */
export interface EgressRow {
  host: string
  ports: number[]
}

export const MAX_EGRESS_HOSTS = 64
export const MAX_PORTS = 16
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/

/** Why a host is not one the server takes, or null. */
export function hostProblem(raw: string): string | null {
  const host = raw.trim().toLowerCase().replace(/\.$/, '')
  if (!host) return 'Enter a host name, such as api.example.com.'
  if (/[/:]/.test(host)) return 'Only the host name: no https://, path or :port.'
  if (host.length > 253) return 'At most 253 characters.'
  let labels = host.split('.')
  if (labels[0] === '*') {
    labels = labels.slice(1)
    if (labels.length < 2) return 'A wildcard names a domain below it, such as *.example.com.'
  }
  if (labels.length < 2) return 'Give the full name, such as api.example.com.'
  if (labels.every((label) => /^\d+$/.test(label))) return 'An address, not a host name: the server allows addresses itself.'
  if (!labels.every((label) => LABEL.test(label))) return 'Letters, digits and hyphens between dots; a * only as the whole first part.'
  return null
}

/** Why one port is not a number from 1 to 65535, or null. */
export function portProblem(raw: string): string | null {
  const text = raw.trim()
  if (!/^\d+$/.test(text) || Number(text) < 1 || Number(text) > 65535) return 'A port is a number from 1 to 65535.'
  return null
}

export function rowsOf(hosts: EgressHost[] | undefined): EgressRow[] {
  return (hosts ?? []).map((h) => ({ host: h.host, ports: [...(h.ports ?? [])] }))
}

/** The rows as the server takes them; blank rows dropped. */
export function hostsOf(rows: EgressRow[]): EgressHost[] {
  return rows
    .filter((r) => r.host.trim())
    .map((r) => ({ host: r.host.trim().toLowerCase().replace(/\.$/, ''), ports: [...new Set(r.ports)].sort((a, b) => a - b) }))
}

/** The first problem in the list as a whole, for the save. */
export function listProblem(rows: EgressRow[]): string | null {
  const filled = rows.filter((r) => r.host.trim())
  if (filled.length > MAX_EGRESS_HOSTS) return `At most ${MAX_EGRESS_HOSTS} hosts.`
  for (const row of filled) {
    const problem = hostProblem(row.host)
    if (problem) return `${row.host.trim()}: ${problem}`
  }
  const seen = new Set<string>()
  for (const host of hostsOf(rows).map((h) => h.host)) {
    if (seen.has(host)) return `${host} is listed twice.`
    seen.add(host)
  }
  return null
}
