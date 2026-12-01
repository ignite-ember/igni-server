import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { DetailSection } from '../../ui/DetailSection'
import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { EffectiveRunLimits, PlatformRunCaps, RunLimitsValues } from '../../types'
import { LastChanged, RunLimitsForm } from './RunLimitsForm'

/** igni's own limits, what applies where the platform sets nothing. */
const IGNI_DEFAULTS: EffectiveRunLimits = {
  max_tool_calls: 40,
  max_turn_seconds: 300,
  max_turn_tokens: 0,
  detect_loops: true,
}

/** The super admin's caps on an agent's turn: every organisation's ceiling. */
export function RunCapsSection() {
  const queryClient = useQueryClient()
  const caps = useQuery({
    queryKey: ['run-caps'],
    queryFn: () => client.get<PlatformRunCaps>('/portal/run-caps').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (values: RunLimitsValues) => client.put('/portal/run-caps', values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['run-caps'] })
      queryClient.invalidateQueries({ queryKey: ['run-quota'] })
    },
  })

  if (!caps.data) return null
  return (
    <DetailSection
      title="Agent limits (server maximum)"
      footer={<span className="help-line">Organisations can set stricter limits on their own Agent limits page, never looser.</span>}
    >
      <RunLimitsForm
        label="Server agent limits"
        values={caps.data}
        above={IGNI_DEFAULTS}
        aboveName="igni"
        onSave={async (values) => {
          try {
            await save.mutateAsync(values)
          } catch (error) {
            throw new Error(refusalOf(error), { cause: error })
          }
        }}
      />
      <LastChanged by={caps.data.updated_by} at={caps.data.updated_at} />
    </DetailSection>
  )
}
