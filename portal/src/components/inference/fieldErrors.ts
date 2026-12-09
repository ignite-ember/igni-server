import type { AuthMethodInfo, AuthSetting, BackendKind } from '../../types'
import { type AuthDraft, METHODS, SETTINGS } from './auth'
import { isCloud, KINDS } from './kinds'

/** A field of a connection's address or sign-in that a problem can be shown under. */
export type DraftField = 'address' | 'region' | 'project' | 'auth' | 'secret' | AuthSetting

/** What is wrong with each field, by field. */
export type FieldErrors = Partial<Record<DraftField, string>>

/** The field that says where a connection is: its endpoint, its region, or none when the address is not asked. */
export function addressField(kind: BackendKind, addressShown = true): DraftField | null {
  if (!addressShown) return null
  const shape = KINDS[kind].address
  return shape === 'url' || shape === 'url-optional' ? 'address' : 'region'
}

/**
 * The field refused credentials show under: the secret when the method has
 * one (an own server's key included), else its first setting (a role, a
 * client ID), else the method itself (the server's own identity).
 */
export function credentialsField(kind: BackendKind, method: AuthMethodInfo | undefined): DraftField {
  if (!isCloud(kind) || method?.secret) return 'secret'
  const [first] = method?.settings ?? []
  return first ?? 'auth'
}

/** Each setting the method needs that is blank, and its secret when it has one and none was typed. */
export function missingAuth(method: AuthMethodInfo | undefined, auth: AuthDraft): FieldErrors {
  const errors: FieldErrors = {}
  if (!method) return errors
  for (const name of method.settings) {
    if (!(auth.settings[name] ?? '').trim()) errors[name] = `Enter the ${lowerFirst(SETTINGS[name].label)}.`
  }
  if (method.secret && !auth.secret.trim()) {
    errors.secret = METHODS[auth.method].secretIsMultiline
      ? 'Paste the service account’s JSON key.'
      : `Enter the ${lowerFirst(METHODS[auth.method].secretLabel)}.`
  }
  return errors
}

/**
 * The field a refusal of the whole draft belongs under, from the server's
 * sentence: an address on the server itself, or a method that signs as the
 * server. Null when it is about neither, so it shows by the Test button.
 */
export function refusalField(message: string, kind: BackendKind, addressShown = true): DraftField | null {
  if (/is the server itself|metadata service/i.test(message)) return addressField(kind, addressShown)
  if (/not this organisation's|key or credential of your own/i.test(message)) return 'auth'
  return null
}

/** "API key" as it reads inside a sentence, keeping acronyms such as "ARN" and "ID". */
function lowerFirst(label: string): string {
  const [word, ...rest] = label.split(' ')
  const lowered = /^[A-Z][a-z]/.test(word) ? word.toLowerCase() : word
  return [lowered, ...rest].join(' ')
}
