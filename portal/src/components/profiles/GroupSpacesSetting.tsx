/**
 * A group's spaces (service-identity §12.9): how many cloud workspaces each
 * of its people may keep, their default one included, and the profiles they
 * may pick for the others. The group's own profile is always one of them.
 * Both are saved whole, as either changes; the row says "Saved", or why not.
 */

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupAssignment, GroupSpaceProfiles, VmProfilesOverview } from '../../types'
import { TextInput } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'

/** The most spaces a group may let each person keep, as the server allows. */
const MAX_SPACES = 20

interface SpacesBody {
  profile_ids: string[]
  max_spaces: number
}

/** The overview with one group's spaces settings as stored, so the page shows them before the refetch lands. */
function withSpaces(overview: VmProfilesOverview, stored: GroupSpaceProfiles): VmProfilesOverview {
  return {
    ...overview,
    groups: overview.groups.map((g) =>
      g.id === stored.group_id ? { ...g, space_profile_ids: stored.space_profile_ids, max_spaces: stored.max_spaces } : g,
    ),
  }
}

/** "One space each, on Standard" or "Up to 3 spaces each". */
function spacesLine(maxSpaces: number, ownName: string): string {
  return maxSpaces === 1 ? `One space each, on ${ownName}` : `Up to ${maxSpaces} spaces each`
}

export function GroupSpacesSetting({ orgId, group, overview }: { orgId: string; group: GroupAssignment; overview: VmProfilesOverview }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const maxSpaces = group.max_spaces ?? 1
  const listed = group.space_profile_ids ?? []
  const [limit, setLimit] = useState(String(maxSpaces))
  const [error, setError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (body: SpacesBody) =>
      client.put<GroupSpaceProfiles>(`/portal/orgs/${orgId}/groups/${group.id}/space-profiles`, body).then((r) => r.data),
    onSuccess: (stored) => {
      queryClient.setQueryData<VmProfilesOverview>(['vm-profiles', orgId], (old) => old && withSpaces(old, stored))
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
      setError(null)
      flash()
    },
    onError: (refused) => setError(refusalOf(refused)),
  })
  const own = group.vm_profile_id ?? overview.default_profile_id
  const ownName = overview.profiles.find((p) => p.id === own)?.name ?? 'their group’s profile'
  const others = overview.profiles.filter((p) => p.id !== own)
  const toggle = (profileId: string) =>
    save.mutate({
      profile_ids: listed.includes(profileId) ? listed.filter((id) => id !== profileId) : [...listed, profileId],
      max_spaces: maxSpaces,
    })
  const commitLimit = () => {
    const n = Number(limit)
    if (limit.trim() === '' || !Number.isInteger(n) || n < 1 || n > MAX_SPACES) {
      setError(`Between 1 and ${MAX_SPACES}.`)
      return
    }
    if (n !== maxSpaces) save.mutate({ profile_ids: listed, max_spaces: n })
    else setError(null)
  }
  return (
    <SettingRow
      label={group.name}
      hint={`${spacesLine(maxSpaces, ownName)}. Their default space runs on ${ownName}.`}
      saved={saved}
      error={error}
      control={
        <div className="group-spaces">
          <label className="group-spaces-limit">
            <span>Spaces each</span>
            <TextInput
              type="number"
              aria-label={`Spaces each person in ${group.name} may keep`}
              min={1}
              max={MAX_SPACES}
              value={limit}
              disabled={save.isPending}
              style={{ width: 64 }}
              onChange={(e) => setLimit(e.target.value)}
              onBlur={commitLimit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitLimit()
              }}
            />
          </label>
          <fieldset className="org-choice-list" aria-label={`Profiles ${group.name}'s people may pick`} disabled={save.isPending}>
            <label className="ui-check">
              <input type="checkbox" checked disabled />
              <span>{ownName} (the group’s own)</span>
            </label>
            {others.map((profile) => (
              <label key={profile.id} className="ui-check">
                <input type="checkbox" checked={listed.includes(profile.id)} onChange={() => toggle(profile.id)} />
                <span>{profile.name}</span>
              </label>
            ))}
          </fieldset>
        </div>
      }
    />
  )
}
