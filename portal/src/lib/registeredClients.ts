import type { RegisteredClientKind, RegisteredClientState } from '../types'

/** Waiting for a decision first, then what is in use, then what was stopped. */
export const STATE_ORDER: Record<RegisteredClientState, number> = { pending: 0, approved: 1, revoked: 2 }

export const STATE_LABEL: Record<
  RegisteredClientState,
  { text: string; variant: 'attention' | 'success' | 'danger' }
> = {
  pending: { text: 'Waiting for approval', variant: 'attention' },
  approved: { text: 'Approved', variant: 'success' },
  revoked: { text: 'Revoked', variant: 'danger' },
}

/** What a registration is, in a word for its badge. */
export const KIND_LABEL: Record<RegisteredClientKind, string> = {
  service: 'Service',
  app: 'App',
  platform: 'Platform',
}

/**
 * The page a registration is listed on. Platform clients — Fleet's
 * gateway and node agents — serve every organisation and are offered to
 * none, so they are not extensions: they have their own Platform page.
 */
export function listPath(kind: RegisteredClientKind | undefined): '/platform' | '/extensions' {
  return kind === 'platform' ? '/platform' : '/extensions'
}

/** A registration's own page, under the page it is listed on. */
export function clientPath(registration: { kind?: RegisteredClientKind; client_id: string }): string {
  return `${listPath(registration.kind)}/${encodeURIComponent(registration.client_id)}`
}

/** Waiting first; newest first within each state. */
export function inDecisionOrder<T extends { state: RegisteredClientState; created_at: string }>(clients: T[]): T[] {
  return [...clients].sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.created_at.localeCompare(a.created_at))
}
