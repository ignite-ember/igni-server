import type { GroupApprovalSettings } from '../../types'

/** A group with no approval settings. */
export const NO_APPROVAL_SETTINGS: GroupApprovalSettings = {
  tiers: [],
  require_signed_from_tier: null,
  docchain_project: null,
  approvers: [],
}

/** The settings as the server takes them: rules without a match dropped, the project trimmed. */
export function settingsToSave(draft: GroupApprovalSettings): GroupApprovalSettings {
  return {
    tiers: draft.tiers.map((rule) => ({ ...rule, match: rule.match.trim() })).filter((rule) => rule.match !== ''),
    require_signed_from_tier: draft.require_signed_from_tier,
    docchain_project: draft.docchain_project?.trim() || null,
    approvers: draft.approvers,
  }
}
