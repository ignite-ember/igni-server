import { useState } from 'react'

import { Button } from '../../ui/Button'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'
import { hostProblem, MAX_EGRESS_HOSTS, MAX_PORTS, portProblem, type EgressRow } from './egressHosts'

/** One port at a time: typed and added with Enter or Add, each shown as a chip that removes itself. */
function Ports({ index, ports, onChange, labelled }: { index: number; ports: number[]; onChange: (ports: number[]) => void; labelled: boolean }) {
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const add = () => {
    if (!draft.trim()) return
    const problem = portProblem(draft)
    if (problem) return setError(problem)
    setError(null)
    setDraft('')
    if (!ports.includes(Number(draft))) onChange([...ports, Number(draft)].sort((a, b) => a - b))
  }
  return (
    <div>
      {labelled && <span className="egress-host-label">Ports</span>}
      <div className="egress-ports">
        {ports.length === 0 && <span className="help-line">Every port</span>}
        {ports.map((port) => (
          <Chip key={port}>
            {port}
            <button type="button" aria-label={`Remove port ${port} from host ${index + 1}`} onClick={() => onChange(ports.filter((p) => p !== port))}>
              ×
            </button>
          </Chip>
        ))}
        {ports.length < MAX_PORTS && (
          <TextInput
            mono
            className="egress-port-input"
            inputMode="numeric"
            value={draft}
            placeholder="+ port"
            aria-label={`Add a port to host ${index + 1}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                add()
              }
            }}
            onBlur={add}
          />
        )}
      </div>
      {error && <span className="ui-error" role="alert">{error}</span>}
    </div>
  )
}

/** The hosts a profile's workspaces may reach, edited in place: a row per host, checked as it is typed. */
export function EgressHostsEditor({ rows, onChange }: { rows: EgressRow[]; onChange: (rows: EgressRow[]) => void }) {
  const set = (index: number, change: Partial<EgressRow>) => onChange(rows.map((row, i) => (i === index ? { ...row, ...change } : row)))

  return (
    <div className="egress-hosts" role="group" aria-label="Hosts workspaces may reach">
      <p className="help-line">
        Leave empty to allow the whole internet. List hosts to allow only those: each name, or <span className="mono">*.example.com</span> for every
        name below it, and its ports (none: every port). On ports 80 and 443 only the listed names open; on another port, any site on the
        same address does.
      </p>
      {rows.map((row, index) => {
        const hostError = row.host.trim() ? hostProblem(row.host) : null
        return (
          <div className="egress-host" key={index}>
            <label>
              {index === 0 && <span className="egress-host-label">Host</span>}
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
            <Ports index={index} ports={row.ports} labelled={index === 0} onChange={(ports) => set(index, { ports })} />
            <span className={index === 0 ? 'egress-host-remove egress-host-remove--first' : 'egress-host-remove'}>
              <Button variant="icon" size="sm" label={`Remove host ${index + 1}`} icon={<Icon name="close" />} onClick={() => onChange(rows.filter((_, i) => i !== index))} />
            </span>
          </div>
        )
      })}
      {rows.length < MAX_EGRESS_HOSTS && (
        <div>
          <Button size="sm" icon={<Icon name="plus" />} onClick={() => onChange([...rows, { host: '', ports: [443] }])}>
            Add host
          </Button>
        </div>
      )}
    </div>
  )
}
