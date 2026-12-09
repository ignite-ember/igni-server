/**
 * What testing a draft connection means for the page: which problems show
 * under which field, and whether its models are picked from a list or
 * added one at a time.
 */

import type { AuthMethodInfo, ConnectionCheck } from '../../../types'
import { addressField, credentialsField, type FieldErrors, missingAuth } from '../fieldErrors'
import { isCloud, KINDS } from '../kinds'
import { addressProblem, type NodeDraft } from '../nodeDraft'
import type { Provider } from './providers'

/** A sentence from the server, ready to be followed by another. */
function sentence(text: string): string {
  const trimmed = text.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** What has to be filled in before the connection can be tested, each under its own field. */
export function missingFields(provider: Provider, draft: NodeDraft, method: AuthMethodInfo | undefined): FieldErrors {
  const errors: FieldErrors = {}
  const shape = KINDS[draft.kind].address
  if (shape === 'project-region') {
    if (!draft.project.trim()) errors.project = 'Enter the project.'
    if (!draft.region.trim()) errors.region = 'Enter the region.'
  } else if (shape === 'region') {
    if (!draft.region.trim()) errors.region = 'Enter the region.'
  } else if (!provider.baseUrl) {
    const problem = addressProblem(draft)
    if (problem) errors.address = problem
  }
  if (isCloud(draft.kind)) return { ...errors, ...missingAuth(method, draft.auth) }
  if (provider.keyRequired && !draft.apiKey.trim()) errors.secret = 'Enter the API key.'
  return errors
}

/** What the fix for refused credentials names: the key, when they are one. */
export function credentialsWord(draft: NodeDraft, method: AuthMethodInfo | undefined): string {
  return !isCloud(draft.kind) || method?.secret === 'api_key' ? 'the key' : 'them'
}

/** The problems a test answered with, under the fields they are about; the rest is said by the Test button. */
export interface CheckProblems {
  errors: FieldErrors
  general: string | null
}

/** Where what a test found wrong shows: refused credentials under them, an address nothing answers at under it. */
export function checkProblems(check: ConnectionCheck, provider: Provider, draft: NodeDraft, method: AuthMethodInfo | undefined): CheckProblems {
  if (check.credentials === 'refused') {
    const said = sentence(check.detail ?? 'The provider refused these credentials')
    const field = credentialsField(draft.kind, method)
    return { errors: { [field]: `${said} Check ${credentialsWord(draft, method)} and test again.` }, general: null }
  }
  if (check.reachable === false) {
    const said = check.detail ? `Nothing answered: ${sentence(check.detail)}` : 'Nothing answered.'
    const own = provider.id === 'own'
    const fix = own
      ? ' Check the address and that the server is running. If it is not up yet, you can add it anyway.'
      : ` Check the ${KINDS[draft.kind].address === 'region' || KINDS[draft.kind].address === 'project-region' ? 'region' : 'endpoint'} and test again.`
    const field = addressField(draft.kind, !provider.baseUrl)
    return field ? { errors: { [field]: said + fix }, general: null } : { errors: {}, general: said + fix }
  }
  return { errors: {}, general: null }
}

/** Whether the models are ticked in a list, or added by ID. */
export type ModelsMode = 'listed' | 'by-id'

/** How the page goes on after a test: whether the models step opens, and how its models are chosen. */
export function modelsModeOf(check: ConnectionCheck | null, addedAnyway: boolean): ModelsMode | null {
  if (!check || check.credentials === 'refused') return null
  if (check.reachable === false) return addedAnyway ? 'by-id' : null
  return check.listing === 'listed' ? 'listed' : 'by-id'
}
