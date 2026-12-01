import type { NodeProbeResult } from '../../types'
import { Callout } from '../../ui/Callout'
import { StatusChip } from '../../ui/StatusChip'
import { countOf } from '../../utils/plural'

/** What Check found at the address, and the models it offers to route. */
export function ProbeOutcome({
  probe,
  models,
  onToggleModel,
}: {
  probe: NodeProbeResult
  models: string[]
  onToggleModel: (name: string) => void
}) {
  if (probe.needs_credentials) {
    return (
      <Callout tone="attention">
        <strong>That server wants a token.</strong> It answered but refused the request. A vLLM server started with{' '}
        <code>--api-key</code> protects <code>/v1</code>, which is what igni asks. Put the token above and press Check again.
      </Callout>
    )
  }

  if (!probe.reachable) {
    return (
      <Callout tone="attention">
        <strong>That address did not answer.</strong> {probe.detail ?? 'No response.'} You can still add it: it shows as
        failed until it comes up.
      </Callout>
    )
  }

  return (
    <div className="form-stack">
      <div>
        <StatusChip status="ok">Connected</StatusChip> <span className="small muted">{countOf(probe.models.length, 'model')}</span>
      </div>
      <p className="help-line">
        Pick which to route here. On a server started with <code>--enable-lora</code> the adapters appear beside the base
        model.
      </p>
      {probe.models.map((name) => (
        <label key={name} className="ui-check">
          <input type="checkbox" checked={models.includes(name)} onChange={() => onToggleModel(name)} />
          <span>{name}</span>
        </label>
      ))}
      {probe.models.length === 0 && (
        <p className="help-line">It answered but listed no models, so there is nothing to route here yet.</p>
      )}
    </div>
  )
}
