import type { ConnectionCheck } from '../../../types'
import { Button } from '../../../ui/Button'
import { StatusChip } from '../../../ui/StatusChip'
import type { Status } from '../../../ui/StatusDot'
import { countOf } from '../../../utils/plural'
import type { Provider } from './providers'
import '../inference.css'

/** What a test came to, beside its button; what is wrong with a field is said under that field. */
export function CheckOutcome({
  check,
  provider,
  addedAnyway,
  onAddAnyway,
}: {
  check: ConnectionCheck
  provider: Provider
  addedAnyway: boolean
  onAddAnyway: () => void
}) {
  const latency = check.latency_ms == null ? '' : ` · ${Math.round(check.latency_ms)} ms`
  const [status, word, line] = summaryOf(check, latency)
  const unreachableOwn = check.reachable === false && provider.id === 'own'
  return (
    <div className="connection-test-outcome" role="status">
      <StatusChip status={status}>{word}</StatusChip>
      {line && <span className="small muted">{line}</span>}
      {unreachableOwn &&
        (addedAnyway ? (
          <span className="small muted">Adding it anyway: choose its models below.</span>
        ) : (
          <Button size="sm" variant="ghost" onClick={onAddAnyway}>
            Add it anyway
          </Button>
        ))}
    </div>
  )
}

function summaryOf(check: ConnectionCheck, latency: string): [Status, string, string | null] {
  if (check.credentials === 'refused') return ['broken', 'Credentials refused', null]
  if (check.reachable === false) return ['broken', 'Nothing answered', null]
  if (check.listing === 'listed') {
    return ['ok', `Connected${latency}`, check.models.length === 0 ? 'It lists no models.' : `Found ${countOf(check.models.length, 'model')}.`]
  }
  if (check.listing === 'failed') return ['attention', 'Answered without a model list', check.detail]
  if (check.credentials === 'obtained' || check.credentials === 'accepted') return ['ok', `Signed in${latency}`, null]
  return ['off', 'Not checked yet', 'The credentials are checked when you test a model below.']
}
