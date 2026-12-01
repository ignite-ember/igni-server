/**
 * The server's refusal while an account still holds a password an admin issued.
 *
 * Every route but `/change-password` answers 403 with
 * `{detail: {code: 'password_change_required', message}}` until the person
 * chooses their own, so the portal sends them to choose one, wherever they were.
 */

export const PASSWORD_CHANGE_REQUIRED = 'password_change_required'

export const CHOOSE_PASSWORD_PATH = '/choose-password'

/** Whether a response body is the password-change refusal. */
export function isPasswordChangeRefusal(body: unknown): boolean {
  const detail = (body as { detail?: { code?: unknown } } | null)?.detail
  return typeof detail === 'object' && detail !== null && detail.code === PASSWORD_CHANGE_REQUIRED
}

/** The choose-password page, carrying where to go once the password is chosen. */
export function choosePasswordPath(returnTo: string): string {
  return `${CHOOSE_PASSWORD_PATH}?returnTo=${encodeURIComponent(returnTo)}`
}
