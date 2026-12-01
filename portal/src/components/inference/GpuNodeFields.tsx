import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import type { NodeProbeResult } from '../../types'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { PasswordInput, TextInput } from '../../ui/inputs'
import { KINDS } from './kinds'
import { type NodeDraft, probeRequestOf, suggestedNodeId, toggledModels } from './nodeDraft'
import { ProbeOutcome } from './ProbeOutcome'
import './inference.css'

/**
 * Your own GPU server in two steps: say where it is, press Check, and pick
 * from the models actually there — a mistyped model id never errors, it
 * just never matches a request.
 */
export function GpuNodeFields({
  draft,
  probe,
  onChange,
  onProbe,
  onError,
}: {
  draft: NodeDraft
  probe: NodeProbeResult | null
  onChange: (change: Partial<NodeDraft>) => void
  onProbe: (probe: NodeProbeResult | null) => void
  onError: (error: string | null) => void
}) {
  const check = useMutation({
    mutationFn: () =>
      client.post<NodeProbeResult>('/portal/inference/nodes/discover', probeRequestOf(draft)).then((r) => r.data),
    onMutate: () => onError(null),
    onSuccess: (result) => {
      onProbe(result)
      onChange({ models: result.models, nodeId: draft.nodeId || (suggestedNodeId(draft.baseUrl) ?? '') })
    },
    onError: () => onError('Could not reach that address.'),
  })

  return (
    <>
      <div className="field-with-action">
        <Field label="Address" hint={KINDS.openai.endpointCaption}>
          <TextInput
            value={draft.baseUrl}
            placeholder={KINDS.openai.endpointPlaceholder}
            onChange={(e) => {
              onChange({ baseUrl: e.target.value })
              onProbe(null)
            }}
          />
        </Field>
        <Button onClick={() => check.mutate()} busy={check.isPending} disabled={!draft.baseUrl}>
          Check
        </Button>
      </div>

      <Field label="Token" hint="Only if the server sits behind an auth proxy. Most private-network vLLM servers have none.">
        <PasswordInput value={draft.apiKey} onChange={(e) => onChange({ apiKey: e.target.value })} />
      </Field>

      {probe && (
        <ProbeOutcome
          probe={probe}
          models={draft.models}
          onToggleModel={(name) => onChange({ models: toggledModels(draft.models, name) })}
        />
      )}
    </>
  )
}
