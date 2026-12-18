import type { LicenceModuleStatus, LicenceState, LicensedModule, RegisteredClient, RegisteredClientState } from '../../types'
import type { Status } from '../../ui/StatusDot'

export const MODULE_NAMES: Record<LicensedModule, string> = {
  codeindex: 'CodeIndex',
  docchain: 'DocChain',
  fleet: 'Fleet',
  factory: 'Factory',
  autopilot: 'Autopilot',
}

/**
 * Modules that are the cloud's own components rather than extensions:
 * Fleet's gateway and node agents serve every organisation and are never
 * offered to one, so they are on the Platform page, not under Extensions.
 */
export const PLATFORM_MODULES: ReadonlySet<LicensedModule> = new Set<LicensedModule>(['fleet'])

/** One line each, from the modules' READMEs; Autopilot has none yet, so it says nothing. */
export const MODULE_DESCRIPTIONS: Record<LicensedModule, string | null> = {
  codeindex: 'Search and index your git repositories.',
  docchain: 'Documents with versions, sources and a chain an auditor can check.',
  fleet: 'A cloud workspace for each person.',
  factory: 'Build and fine-tune your own models.',
  autopilot: null,
}

/** A module's licence standing as a chip. */
export const LICENCE_STATE: Record<LicenceState, { status: Status; word: string }> = {
  valid: { status: 'ok', word: 'Licensed' },
  grace: { status: 'attention', word: 'Grace period' },
  read_only: { status: 'broken', word: 'Read-only' },
  unlicensed: { status: 'off', word: 'Not licensed' },
}

/** A registration's state as a chip. */
export const CLIENT_STATE: Record<RegisteredClientState, { status: Status; word: string }> = {
  pending: { status: 'attention', word: 'Waiting for approval' },
  approved: { status: 'ok', word: 'Approved' },
  revoked: { status: 'broken', word: 'Revoked' },
}

/** The day a licence date falls on, in UTC: its dates are UTC midnights. */
export function licenceDay(value: string | null): string {
  return value ? new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' }) : '—'
}

/** The licence's meta words for a module: when it ends, and for how many people. */
export function licenceMeta(status: LicenceModuleStatus): string[] {
  if (status.state === 'unlicensed') return []
  const words: string[] = []
  if (status.expires) words.push(`${status.state === 'valid' ? 'Expires' : 'Expired'} ${licenceDay(status.expires)}`)
  // The Factory is not sold by the person, so a licensed one has no band.
  words.push(status.users !== null ? `Up to ${status.users} people` : 'Any number of people')
  return words
}

const squash = (s: string | undefined | null) => (s ?? '').toLowerCase().replace(/[^a-z]/g, '')

/** The paid module a registration is, when its name or its extension's says so. */
export function moduleOf(registration: RegisteredClient): LicensedModule | null {
  const names = [squash(registration.name), squash(registration.extension?.name)]
  const found = (Object.keys(MODULE_NAMES) as LicensedModule[]).find((m) => names.some((n) => n === m || n.startsWith(m)))
  return found ?? null
}
