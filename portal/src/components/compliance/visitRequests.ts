/**
 * The data requests answered on the spot — a person's data export (a report)
 * and a redaction — which the server does not keep. They are listed for this
 * visit: held here, outside any one page, so a report started on New request
 * keeps collecting and is waiting on Data requests when the admin lands
 * there. A reload forgets them, as the Data requests tab says.
 */

import { useSyncExternalStore } from 'react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { ErasureResult, SubjectAccessReport } from '../../types'

/** A report or a redaction asked for on this visit. */
export interface VisitRequest {
  id: string
  kind: 'export' | 'redact'
  email: string
  at: string
  state: 'working' | 'ready' | 'failed' | 'cancelled'
  report?: SubjectAccessReport
  result?: ErasureResult
  error?: string
}

let requests: readonly VisitRequest[] = []
const listeners = new Set<() => void>()
const aborts = new Map<string, AbortController>()

function set(next: readonly VisitRequest[]) {
  requests = next
  listeners.forEach((listener) => listener())
}

function update(id: string, change: Partial<VisitRequest>) {
  set(requests.map((r) => (r.id === id ? { ...r, ...change } : r)))
}

/** Start collecting `email`'s report; it is listed at once, as collecting. */
export function startExport(email: string): void {
  const id = crypto.randomUUID()
  const controller = new AbortController()
  aborts.set(id, controller)
  set([{ id, kind: 'export', email, at: new Date().toISOString(), state: 'working' }, ...requests])
  client
    .post<SubjectAccessReport>('/portal/subject-access', { email }, { signal: controller.signal })
    .then((r) => update(id, { state: 'ready', report: r.data }))
    .catch((error: unknown) => {
      if (controller.signal.aborted) return
      update(id, { state: 'failed', error: refusalOf(error) })
    })
    .finally(() => aborts.delete(id))
}

/** Stop a report still collecting. */
export function cancelExport(id: string): void {
  aborts.get(id)?.abort()
  update(id, { state: 'cancelled' })
}

/** List a redaction the server has done. */
export function addRedaction(email: string, result: ErasureResult): void {
  set([{ id: crypto.randomUUID(), kind: 'redact', email, at: new Date().toISOString(), state: 'ready', result }, ...requests])
}

/** Forget every request of this visit: for tests, which share the module. */
export function forgetVisitRequests(): void {
  aborts.forEach((controller) => controller.abort())
  aborts.clear()
  set([])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** This visit's reports and redactions, newest first. */
export function useVisitRequests(): readonly VisitRequest[] {
  return useSyncExternalStore(subscribe, () => requests)
}
