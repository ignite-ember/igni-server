import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Stack, Text } from '@primer/react'
import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgRunQuota, RunLimitsValues } from '../../types'
import { LastChanged, RunLimitsForm } from './RunLimitsForm'
import { describeRunLimits } from './runLimitsText'

/** An organisation's own limits on an agent's turn, under the platform's caps. */
export function RunQuotaSection({
  orgId,
  name,
  onSaved,
}: {
  orgId: string
  name: string
  onSaved: (message: string, ok: boolean) => void
}) {
  const queryClient = useQueryClient()
  const quota = useQuery({
    queryKey: ['run-quota', orgId],
    queryFn: () => client.get<OrgRunQuota>(`/portal/orgs/${orgId}/run-quota`).then((r) => r.data),
    enabled: !!orgId,
  })
  const save = useMutation({
    mutationFn: (values: RunLimitsValues) => client.put(`/portal/orgs/${orgId}/run-quota`, values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['run-quota', orgId] })
      onSaved(`Turn limits for ${name} saved. Its people's sessions pick them up with their next group pack.`, true)
    },
    onError: (error) => onSaved(refusalOf(error), false),
  })

  if (!quota.data) return null
  return (
    <Stack gap="condensed" role="listitem" aria-label={`${name}: turn limits`}>
      <Text weight="semibold">{name}</Text>
      <Text size="small">The platform allows at most: {describeRunLimits(quota.data.caps.effective)}.</Text>
      <RunLimitsForm
        key={quota.data.updated_at ?? 'unset'}
        label={`${name}: turn limits`}
        values={quota.data}
        above={quota.data.caps.effective}
        aboveName="the platform"
        saving={save.isPending}
        onSave={(values) => save.mutate(values)}
      />
      <Text size="small">Sessions run under: {describeRunLimits(quota.data.effective)}.</Text>
      <LastChanged by={quota.data.updated_by} at={quota.data.updated_at} />
    </Stack>
  )
}
