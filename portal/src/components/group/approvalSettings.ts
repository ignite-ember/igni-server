import type { GroupApprovalSettings } from '../../types'

/** A group with no approval settings. */
export const NO_APPROVAL_SETTINGS: GroupApprovalSettings = {
  tiers: [],
  require_signed_from_tier: null,
  docchain_project: null,
  remote: false,
  approvers: [],
}

/** How long a rule's requests may wait, as the portal offers it; the server takes any whole minute to 30 days. */
export const WAITS: readonly number[] = [15 * 60, 60 * 60, 4 * 60 * 60, 24 * 60 * 60, 3 * 86400, 7 * 86400, 30 * 86400]

/** A wait in the largest whole unit: "15 minutes", "1 hour", "3 days"; a day is "24 hours", as igni's default is said. */
export function waitLabel(seconds: number): string {
  if (seconds === 86400) return '24 hours'
  const units: [number, string][] = [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ]
  const [size, unit] = units.find(([size]) => seconds % size === 0) ?? units[units.length - 1]
  const count = seconds / size
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

/** The settings as the server takes them: rules without a match dropped, the project trimmed, no phone wait without it. */
export function settingsToSave(draft: GroupApprovalSettings): GroupApprovalSettings {
  const project = draft.docchain_project?.trim() || null
  return {
    tiers: draft.tiers
      .map((rule) => ({ match: rule.match.trim(), tier: rule.tier, ttl_seconds: rule.ttl_seconds ?? null }))
      .filter((rule) => rule.match !== ''),
    require_signed_from_tier: draft.require_signed_from_tier,
    docchain_project: project,
    remote: project !== null && draft.remote,
    approvers: draft.approvers,
  }
}
