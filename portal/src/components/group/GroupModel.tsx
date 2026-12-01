import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AvailableModels } from '../../types'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

/** The select's value for "no pin": the deployment default. */
const DEFAULT = ''

/**
 * Which model this group's people get when they name none, as a setting
 * row that saves on change.
 *
 * Usually a LoRA adapter. The list comes from the deployment, because
 * adapter names are whatever somebody passed to `--lora-modules`. Only
 * what a caller does not specify is affected: an explicit request still
 * wins.
 */
export function GroupModel({ groupId, current, isAdmin }: { groupId: string; current: string | null; isAdmin: boolean }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()

  // The portal endpoint, not /chat/models: that one authenticates a real
  // user JWT, answers the portal session 401, and the client treats a 401
  // as an expired session and signs the admin out.
  const modelsQuery = useQuery({
    queryKey: ['portal-inference-models'],
    queryFn: () => client.get<AvailableModels>('/portal/inference/models').then((r) => r.data),
    enabled: isAdmin,
  })

  const setModel = useMutation({
    // An empty string clears it: null already means "not supplied" on a partial update.
    mutationFn: (model: string | null) =>
      client.patch(`/portal/groups/${groupId}`, { default_model: model ?? '' }).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      flash()
    },
  })

  // Only what /v1/chat/completions serves: a pin applies to a chat request
  // that names no model, and a /v1/messages request always names one.
  const served = modelsQuery.data?.chat_completions ?? modelsQuery.data?.models ?? []
  const models = current && !served.includes(current) ? [current, ...served] : served

  const hint = "Used when a person or agent doesn't pick one. An agent can name its own, and a request that names a model still gets it."

  return (
    <SettingRow
      label="Default model"
      hint={hint}
      saved={saved}
      error={setModel.isError ? refusalOf(setModel.error, 'Failed to set the model') : undefined}
      control={
        isAdmin ? (
          <Select
            aria-label="Default model"
            value={current ?? DEFAULT}
            disabled={setModel.isPending}
            onChange={(e) => setModel.mutate(e.target.value === DEFAULT ? null : e.target.value)}
          >
            <option value={DEFAULT}>Deployment default</option>
            {models.map((model) => (
              <option key={model} value={model}>
                {model}
              </option>
            ))}
          </Select>
        ) : (
          <span className="small muted">{current ?? 'Deployment default'}</span>
        )
      }
    />
  )
}
