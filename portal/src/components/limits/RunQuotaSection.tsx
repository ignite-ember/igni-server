import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { DetailSection } from '../../ui/DetailSection'
import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgRunQuota, RunLimitsValues } from '../../types'
import { LastChanged, RunLimitsForm } from './RunLimitsForm'
import { describeRunLimits } from './runLimitsText'

/** An organisation's own limits on an agent's turn, in place of the server's defaults. */
export function RunQuotaSection({ orgId, name }: { orgId: string; name: string }) {
  const queryClient = useQueryClient()
  const quota = useQuery({
    queryKey: ['run-quota', orgId],
    queryFn: () => client.get<OrgRunQuota>(`/portal/orgs/${orgId}/run-quota`).then((r) => r.data),
    enabled: !!orgId,
  })
  const save = useMutation({
    mutationFn: (values: RunLimitsValues) => client.put(`/portal/orgs/${orgId}/run-quota`, values),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['run-quota', orgId] }),
  })

  if (!quota.data) return null
  return (
    <>
      <DetailSection title={`${name}: agent limits`} footer={<span className="help-line">The server default is {describeRunLimits(quota.data.defaults.effective)}.</span>}>
        <RunLimitsForm
          label={`${name}: agent limits`}
          values={quota.data}
          above={quota.data.defaults.effective}
          aboveName="the server"
          onSave={async (values) => {
            try {
              await save.mutateAsync(values)
            } catch (error) {
              throw new Error(refusalOf(error), { cause: error })
            }
          }}
        />
      </DetailSection>
      <p className="help-line">
        In effect now: {describeRunLimits(quota.data.effective)}. When a limit is hit, the assistant stops and tells the
        person which limit it reached.
      </p>
      <LastChanged by={quota.data.updated_by} at={quota.data.updated_at} />
    </>
  )
}
