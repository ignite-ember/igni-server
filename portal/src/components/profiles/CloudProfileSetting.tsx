import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { useVmProfiles } from '../../hooks/useVmProfiles'
import type { VmProfilesOverview } from '../../types'
import { opensLine } from './assignments'
import { ProfilePickerRow } from './ProfilePickerRow'

const LABEL = 'Cloud workspace profile'

/** The overview with one group's or app's profile changed, so the page shows the choice before the refetch lands. */
function withProfile(overview: VmProfilesOverview, kind: 'group' | 'app', id: string, profileId: string | null): VmProfilesOverview {
  const set = <T extends { id: string; vm_profile_id: string | null }>(rows: T[]) =>
    rows.map((row) => (row.id === id ? { ...row, vm_profile_id: profileId } : row))
  return kind === 'group' ? { ...overview, groups: set(overview.groups) } : { ...overview, apps: set(overview.apps) }
}

/**
 * A group's or a group-less app's own cloud workspace profile, the one
 * place each is changed: a setting row that saves as it changes, says
 * "Saved", asks before giving internet access, and says a refusal in the
 * row. The group page and the app's Cloud tab both use it.
 */
export function CloudProfileSetting({
  orgId,
  kind,
  id,
  name,
  value: own = null,
  label = LABEL,
  selectLabel = LABEL,
  hint,
  onSaved,
  onRefused,
}: {
  orgId: string
  kind: 'group' | 'app'
  id: string
  /** The group or app, by name, for the internet-access confirmation. */
  name: string
  /** Its profile as its own page read it, until the overview names it; null is the org default. */
  value?: string | null
  label?: ReactNode
  /** The picker's accessible name; the row's label when that is text. */
  selectLabel?: string
  hint?: ReactNode
  onSaved?: () => void
  /** Where a page that says its refusals in one place takes this one; without it, the row says it. */
  onRefused?: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const overview = useVmProfiles(orgId)
  const assign = useMutation({
    mutationFn: (profileId: string | null) =>
      kind === 'group'
        ? client.put(`/portal/orgs/${orgId}/groups/${id}/vm-profile`, { profile_id: profileId })
        : client.put(`/portal/orgs/${orgId}/apps/${id}/vm-profile`, { profile_id: profileId }),
    onSuccess: (_data, profileId) => {
      queryClient.setQueryData<VmProfilesOverview>(['vm-profiles', orgId], (old) => old && withProfile(old, kind, id, profileId))
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
      onSaved?.()
    },
    onError: (refused) => onRefused?.(refusalOf(refused)),
  })
  const data = overview.data
  const listed = kind === 'group' ? data?.groups.find((g) => g.id === id) : data?.apps.find((a) => a.id === id)
  const value = listed ? listed.vm_profile_id : own
  const opens = opensLine(kind, data?.profiles.find((p) => p.id === (value ?? data.default_profile_id)), value !== null)
  const error = assign.isError && !onRefused
    ? refusalOf(assign.error)
    : overview.isError
      ? refusalOf(overview.error, 'The profiles could not be loaded.')
      : undefined
  return (
    <ProfilePickerRow
      who={name}
      kind={kind}
      label={label}
      selectLabel={selectLabel}
      hint={
        hint || opens ? (
          <>
            {hint} {opens}
          </>
        ) : undefined
      }
      value={value}
      profiles={data?.profiles ?? []}
      disabled={!data || assign.isPending}
      error={error}
      onAssign={(profileId) => assign.mutateAsync(profileId)}
    />
  )
}
