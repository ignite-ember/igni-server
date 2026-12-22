import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { ServerAwakeAllowance } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { CapRow } from './CapRow'

const HOUR = 3600

/** The super admin's default awake time per organisation per month: every organisation without a ceiling of its own. */
export function AwakeAllowanceSection() {
  const queryClient = useQueryClient()
  const allowance = useQuery({
    queryKey: ['awake-allowance'],
    queryFn: () => client.get<ServerAwakeAllowance>('/portal/awake-allowance').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (seconds: number | null) =>
      client.put<ServerAwakeAllowance>('/portal/awake-allowance', { awake_vm_seconds_per_month: seconds }).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.setQueryData(['awake-allowance'], data)
      void queryClient.invalidateQueries({ queryKey: ['vm-quota'] })
    },
  })

  if (!allowance.data) return null
  const seconds = allowance.data.awake_vm_seconds_per_month
  return (
    <DetailSection
      title="Awake time (server default)"
      footer={
        <span className="help-line">
          A super admin can set a different ceiling for one organisation under its Cloud workspaces › Limits. When an organisation uses its month up, its new
          workspaces do not wake until next month.
        </span>
      }
    >
      <CapRow
        label="Awake hours per organisation per month"
        hint="Applies at once to every organisation without a ceiling of its own. Leave empty for no limit."
        initial={seconds === null ? null : Math.round(seconds / HOUR)}
        min={0}
        optional
        emptyLabel="No limit"
        onCommit={async (hours) => {
          try {
            await save.mutateAsync(hours === null ? null : hours * HOUR)
          } catch (error) {
            throw new Error(refusalOf(error), { cause: error })
          }
        }}
      />
    </DetailSection>
  )
}
