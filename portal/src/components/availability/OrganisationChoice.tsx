/** Every organisation, or chosen ones: the super admin's choice for an extension or a shared connection. */

import type { AvailableTo, DeploymentOrg } from '../../types'
import type { OrganisationChoiceValue } from './availableTo'
import { RadioCards } from '../../ui/RadioCards'


export function OrganisationChoice({
  legend,
  value,
  orgs,
  onChange,
  disabled,
}: {
  legend: string
  value: OrganisationChoiceValue
  orgs: DeploymentOrg[]
  onChange: (value: OrganisationChoiceValue) => void
  disabled?: boolean
}) {
  const toggle = (orgId: string) =>
    onChange({
      ...value,
      org_ids: value.org_ids.includes(orgId) ? value.org_ids.filter((id) => id !== orgId) : [...value.org_ids, orgId],
    })
  return (
    <div className="org-choice">
      <RadioCards<AvailableTo>
        legend={legend}
        value={value.available_to}
        disabled={disabled}
        onChange={(available_to) => onChange({ ...value, available_to })}
        options={[
          { value: 'all', title: 'Every organisation', description: 'Every organisation on this server, including new ones.' },
          { value: 'chosen', title: 'Chosen organisations', description: 'Only the organisations ticked below.' },
        ]}
      />
      {value.available_to === 'chosen' && (
        <fieldset className="org-choice-list" disabled={disabled} aria-label={`${legend}: organisations`}>
          {orgs.map((org) => (
            <label key={org.id} className="ui-check">
              <input type="checkbox" checked={value.org_ids.includes(org.id)} onChange={() => toggle(org.id)} />
              <span>{org.display_name}</span>
            </label>
          ))}
          {orgs.length === 0 && <p className="help-line">There are no organisations on this server yet.</p>}
        </fieldset>
      )}
    </div>
  )
}
