import type { AuthMethodInfo } from '../../types'
import { Field } from '../../ui/Field'
import { PasswordInput, Select, Textarea, TextInput } from '../../ui/inputs'
import { type AuthDraft, METHODS, SECRET_STORED, SETTINGS } from './auth'
import type { FieldErrors } from './fieldErrors'

/**
 * How a connection signs in: the methods its provider offers, and the
 * fields the chosen one needs — built from the server's own table, so
 * the form never offers a method the server would refuse.
 *
 * A secret goes in and never comes back. When one is already stored the
 * field says so and may be left blank to keep it.
 */
export function AuthFields({
  methods,
  value,
  onChange,
  secretStored = false,
  errors = {},
}: {
  methods: AuthMethodInfo[]
  value: AuthDraft
  onChange: (next: AuthDraft) => void
  secretStored?: boolean
  /** What is wrong with the method, a setting or the secret, shown under it. */
  errors?: FieldErrors
}) {
  const info = methods.find((m) => m.method === value.method)
  const form = METHODS[value.method]

  function choose(method: string) {
    const chosen = methods.find((m) => m.method === method)
    // A new method starts empty: another method's settings and secret mean nothing to it.
    if (chosen) onChange({ method: chosen.method, settings: {}, secret: '' })
  }

  return (
    <>
      {/* One method is no choice: its caption is enough, and a key's own field says it all. */}
      {methods.length > 1 ? (
        <Field label="Authentication" hint={form.caption} error={errors.auth}>
          <Select value={value.method} onChange={(e) => choose(e.target.value)}>
            {methods.map((m) => (
              <option key={m.method} value={m.method}>
                {METHODS[m.method].label}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <>
          {value.method !== 'api_key' && <p className="help-line">{form.caption}</p>}
          {errors.auth && (
            <p className="ui-error" role="alert">
              {errors.auth}
            </p>
          )}
        </>
      )}

      {[...(info?.settings ?? []), ...(info?.optional ?? [])].map((name) => (
        <Field key={name} label={SETTINGS[name].label} hint={info?.optional.includes(name) ? 'Optional.' : undefined} error={errors[name]}>
          <TextInput
            value={value.settings[name] ?? ''}
            placeholder={SETTINGS[name].placeholder}
            onChange={(e) => onChange({ ...value, settings: { ...value.settings, [name]: e.target.value } })}
          />
        </Field>
      ))}

      {info?.secret && (
        <Field label={form.secretLabel} hint="Stored encrypted and never shown again." error={errors.secret}>
          {form.secretIsMultiline ? (
            <Textarea
              mono
              value={value.secret}
              placeholder={secretStored ? SECRET_STORED : '{"type": "service_account", ...}'}
              onChange={(e) => onChange({ ...value, secret: e.target.value })}
              rows={5}
            />
          ) : (
            <PasswordInput
              value={value.secret}
              placeholder={secretStored ? SECRET_STORED : undefined}
              onChange={(e) => onChange({ ...value, secret: e.target.value })}
            />
          )}
        </Field>
      )}
    </>
  )
}
