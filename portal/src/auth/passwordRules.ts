/**
 * What a new password has to contain, as the server enforces it.
 *
 * Sign-up and password reset both check these before they send, so the
 * person sees what is missing as they type rather than after a refusal.
 */
interface PasswordRule {
  readonly label: string
  readonly test: (password: string) => boolean
}

/** The most bytes the server will hash: bcrypt takes 72 and refuses the rest. */
export const MAX_PASSWORD_BYTES = 72

/** The server's own sentence, so a form that checks before sending says what the server would. */
export const PASSWORD_TOO_LONG = 'Password is too long: use at most 72 characters (fewer with accented letters or emoji)'

export const PASSWORD_RULES: readonly PasswordRule[] = [
  { label: 'At least 8 characters', test: (p) => p.length >= 8 },
  { label: 'One uppercase letter', test: (p) => /[A-Z]/.test(p) },
  { label: 'One lowercase letter', test: (p) => /[a-z]/.test(p) },
  { label: 'One digit', test: (p) => /\d/.test(p) },
  { label: 'One special character', test: (p) => /[^A-Za-z0-9]/.test(p) },
]

/** The labels of the rules `password` breaks; none for an empty one. */
export function missingPasswordRules(password: string): string[] {
  if (!password) return []
  return PASSWORD_RULES.filter((rule) => !rule.test(password)).map((rule) => rule.label)
}

/** Whether the server would refuse `password` for its length: bytes, not characters. */
export function passwordTooLong(password: string): boolean {
  return new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES
}
