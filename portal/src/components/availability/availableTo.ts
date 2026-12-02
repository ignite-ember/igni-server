/** The value of an organisation choice, and how a card says it. */

import type { AvailableTo } from '../../types'

export interface OrganisationChoiceValue {
  available_to: AvailableTo
  org_ids: string[]
}

/** "Available to 3 organisations", or null when it is available to every one. */
export function availableToLine(value: OrganisationChoiceValue): string | null {
  if (value.available_to === 'all') return null
  const count = value.org_ids.length
  return count === 1 ? 'Available to 1 organisation' : `Available to ${count} organisations`
}
