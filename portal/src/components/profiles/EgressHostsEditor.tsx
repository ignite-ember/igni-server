import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'
import { hostProblem, MAX_EGRESS_HOSTS, portsProblem, type EgressRow } from './egressHosts'

/** The hosts a profile's workspaces may reach, edited in place: a row per host, checked as it is typed. */
export function EgressHostsEditor({ rows, onChange }: { rows: EgressRow[]; onChange: (rows: EgressRow[]) => void }) {
  const set = (index: number, change: Partial<EgressRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)))

  return (
    <div className="form-stack" role="group" aria-label="Hosts workspaces may reach">
      <p className="help-line">
        Leave empty to allow the whole internet. List hosts to allow only those: each name, or <span className="mono">*.example.com</span> for every
        name below it, and its ports (empty: every port). Enforced by address, so another site on the same address is reachable too.
      </p>
      {rows.map((row, index) => {
        const hostError = row.host.trim() ? hostProblem(row.host) : null
        const portError = row.ports.trim() ? portsProblem(row.ports) : null
        return (
          <div className="form-row" key={index}>
            <label className="ui-field">
              <span className="ui-field-label">Host</span>
              <TextInput
                mono
                value={row.host}
                placeholder="api.example.com"
                aria-label={`Host ${index + 1}`}
                aria-invalid={hostError ? true : undefined}
                onChange={(e) => set(index, { host: e.target.value })}
              />
              {hostError && <span className="ui-error" role="alert">{hostError}</span>}
            </label>
            <label className="ui-field">
              <span className="ui-field-label">Ports</span>
              <TextInput
                mono
                value={row.ports}
                placeholder="Every port"
                aria-label={`Ports for host ${index + 1}`}
                aria-invalid={portError ? true : undefined}
                onChange={(e) => set(index, { ports: e.target.value })}
              />
              {portError && <span className="ui-error" role="alert">{portError}</span>}
            </label>
            <Button variant="icon" size="sm" label={`Remove host ${index + 1}`} icon={<Icon name="close" />} onClick={() => onChange(rows.filter((_, i) => i !== index))} />
          </div>
        )
      })}
      {rows.length < MAX_EGRESS_HOSTS && (
        <div>
          <Button size="sm" icon={<Icon name="plus" />} onClick={() => onChange([...rows, { host: '', ports: '443' }])}>
            Add host
          </Button>
        </div>
      )}
    </div>
  )
}
