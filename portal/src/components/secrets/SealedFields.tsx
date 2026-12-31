/** What a sealed secret may be used by and with: services the organisation approves, and exact systems. */

import type { SecretService } from '../../types'
import { Field } from '../../ui/Field'
import { Textarea } from '../../ui/inputs'

export function SealedFields({
  services,
  chosen,
  onChosen,
  addresses,
  onAddresses,
  addressError,
}: {
  /** The services that may be named, and any the secret names already. */
  services: SecretService[]
  chosen: string[]
  onChosen: (ids: string[]) => void
  addresses: string
  onAddresses: (text: string) => void
  addressError: string | null
}) {
  return (
    <>
      <fieldset className="ui-field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="ui-label" style={{ padding: 0 }}>Services that may use it</legend>
        {services.length === 0 && <p className="help-line">Your organisation has approved no service yet. You can add one here later.</p>}
        {services.map((service) => (
          <label key={service.client_id} className="switch-row">
            <input
              type="checkbox"
              checked={chosen.includes(service.client_id)}
              onChange={(e) =>
                onChosen(e.target.checked ? [...chosen, service.client_id] : chosen.filter((id) => id !== service.client_id))
              }
            />
            <span>{service.name}</span>
          </label>
        ))}
        <span className="ui-hint">None chosen: no service can use it.</span>
      </fieldset>
      <Field label="Addresses it may be used with" hint="One host and port per line, like db.example.com:5432. No wildcards." error={addressError}>
        <Textarea mono rows={3} spellCheck={false} value={addresses} onChange={(e) => onAddresses(e.target.value)} />
      </Field>
    </>
  )
}
