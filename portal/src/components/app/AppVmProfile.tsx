import { useQueryClient } from '@tanstack/react-query'

import { useVmProfiles } from '../../hooks/useVmProfiles'
import type { OrgApp } from '../../types'
import { SettingRow } from '../../ui/SettingRow'
import { cloudProfileOf, opensLine } from '../profiles/assignments'
import { CloudProfileSetting } from '../profiles/CloudProfileSetting'
import { ProfileChip } from '../profiles/ProfileChip'
import { groupOf } from './appSetup'
import type { OnFeedback } from './feedback'
import { FromGroup } from './FromGroup'

const LABEL = 'Cloud workspace profile'

/** Which profile the app's cloud workspace gets: its own, saved as it changes — or, while it is in a group, the group's, read-only. */
export function AppVmProfile({ app, orgId, onFeedback }: { app: OrgApp; orgId: string; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const profiles = useVmProfiles(orgId)
  const group = groupOf(app)
  if (group) {
    const profileId = profiles.data ? cloudProfileOf(app, profiles.data) : null
    const given = profiles.data?.profiles.find((p) => p.id === (profileId ?? profiles.data.default_profile_id))
    return (
      <SettingRow
        label={LABEL}
        hint={
          <>
            From <FromGroup group={group} />, while the app is in it. Change it on the group. {opensLine('app', given, false)}
          </>
        }
        control={profiles.data ? <ProfileChip overview={profiles.data} profileId={profileId} fromGroup={group.name} /> : null}
      />
    )
  }
  return (
    <CloudProfileSetting
      orgId={orgId}
      kind="app"
      id={app.app_id}
      name={app.name}
      value={app.vm_profile_id}
      hint="How big this app's cloud workspace is and whether it reaches the internet."
      onSaved={() => void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })}
      onRefused={(message) => onFeedback('critical', message)}
    />
  )
}
