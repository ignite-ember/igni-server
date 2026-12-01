import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { PlatformSpaceCaps } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { CapRow } from './CapRow'

/** The super admin's caps on an app's spaces: every organisation's ceiling. */
export function SpaceCapsSection() {
  const queryClient = useQueryClient()
  const caps = useQuery({
    queryKey: ['space-caps'],
    queryFn: () => client.get<PlatformSpaceCaps>('/portal/space-caps').then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (next: PlatformSpaceCaps) =>
      client
        .put<PlatformSpaceCaps>('/portal/space-caps', {
          max_spaces_per_app: next.max_spaces_per_app,
          max_spaces_per_org: next.max_spaces_per_org,
        })
        .then((r) => r.data),
    onSuccess: (data) => {
      queryClient.setQueryData(['space-caps'], data)
      void queryClient.invalidateQueries({ queryKey: ['space-quota'] })
    },
  })

  if (!caps.data) return null
  const current = caps.data
  const apply = async (change: Partial<PlatformSpaceCaps>) => {
    // The latest saved values, so saving one row never puts back the other's old value.
    const latest = queryClient.getQueryData<PlatformSpaceCaps>(['space-caps']) ?? current
    try {
      await save.mutateAsync({ ...latest, ...change })
    } catch (error) {
      throw new Error(refusalOf(error), { cause: error })
    }
  }
  return (
    <DetailSection
      title="App spaces (server maximum)"
      footer={<span className="help-line">Organisations can set lower limits under Cloud workspaces › Limits, never higher.</span>}
    >
      <CapRow
        label="Most spaces per app"
        hint="Leave empty for no maximum."
        initial={current.max_spaces_per_app}
        min={0}
        optional
        emptyLabel="No maximum"
        onCommit={(v) => apply({ max_spaces_per_app: v })}
      />
      <CapRow
        label="Most spaces per organisation"
        hint="Across all of an organisation's apps."
        initial={current.max_spaces_per_org}
        min={0}
        optional
        emptyLabel="No maximum"
        onCommit={(v) => apply({ max_spaces_per_org: v })}
      />
    </DetailSection>
  )
}
