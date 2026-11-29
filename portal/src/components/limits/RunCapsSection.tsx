import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, Text } from '@primer/react'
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
export function RunCapsSection({ onSaved }: { onSaved: (message: string, ok: boolean) => void }) {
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
      onSaved("Agent turn limits saved. Organisations' own limits above them now stop at them.", true)
    },
    onError: (error) => onSaved(refusalOf(error), false),
  })

  if (!caps.data) return null
  return (
    <Stack gap="normal">
      <Text weight="semibold">Agent turns</Text>
      <Text>What one agent turn may spend, everywhere. An organisation may set tighter limits of its own, never looser.</Text>
      <RunLimitsForm
        key={caps.data.updated_at ?? 'defaults'}
        label="Platform turn limits"
        values={caps.data}
        above={IGNI_DEFAULTS}
        aboveName="igni's default"
        saving={save.isPending}
        onSave={(values) => save.mutate(values)}
      />
      <LastChanged by={caps.data.updated_by} at={caps.data.updated_at} />
    </Stack>
  )
}
