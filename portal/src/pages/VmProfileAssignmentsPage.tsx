/**
 * Who gets which cloud workspace profile: each group's, which everyone in
 * it and each app in it gets, and each app in no group's own. Each profile
 * chip links to the one place it is changed: a group's page, or the Cloud
 * tab of an app in no group. A super admin may open any organisation's with
 * `?org=`; another organisation's group and app pages are not theirs to
 * open, so there each row keeps its picker.
 *
 * Each group's spaces are set here (service-identity §12.9): how many cloud
 * workspaces each of its people may keep, and the profiles they may pick.
 */

import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { appsIn, cloudProfileOf, groupProfileReaches } from '../components/profiles/assignments'
import { CloudProfileSetting } from '../components/profiles/CloudProfileSetting'
import { GroupSpacesSetting } from '../components/profiles/GroupSpacesSetting'
import { ProfileChip } from '../components/profiles/ProfileChip'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { useVmProfiles } from '../hooks/useVmProfiles'
import type { AppAssignment, GroupAssignment, GroupMode, OrgGroupList, VmProfilesOverview } from '../types'
import { DetailSection } from '../ui/DetailSection'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell, type PageFrame } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { countOf } from '../utils/plural'

const RULE = "A person gets their group's profile. An app in a group gets its group's; an app in no group has its own."
const WHERE = "Change a group's on the group, and an app's own on the app."

/** A group with the profile its people and apps get, linking to the group page where it is changed. */
function GroupRow({ group, mode, overview }: { group: GroupAssignment; mode: GroupMode | undefined; overview: VmProfilesOverview }) {
  const reaches = groupProfileReaches(mode, appsIn(group.id, overview).length)
  return (
    <SettingRow
      label={group.name}
      hint={countOf(group.member_count, 'person', 'people')}
      control={
        reaches ? (
          <ProfileChip overview={overview} profileId={group.vm_profile_id} to={`/groups/${group.id}`} changeOn={`the ${group.name} group`} />
        ) : (
          <span className="small muted">None: igni runs on their computers</span>
        )
      }
    />
  )
}

/** An app in a group: its group's profile, linking to the group, where it is changed. */
function FromGroupRow({ app, overview }: { app: AppAssignment; overview: VmProfilesOverview }) {
  const group = { id: app.group_id ?? '', name: overview.groups.find((g) => g.id === app.group_id)?.name ?? 'its group' }
  return (
    <SettingRow
      label={app.name}
      hint={`From ${group.name}`}
      control={
        <ProfileChip
          overview={overview}
          profileId={cloudProfileOf(app, overview)}
          fromGroup={group.name}
          to={`/groups/${group.id}`}
          changeOn={`the ${group.name} group`}
        />
      }
    />
  )
}

/** An app in no group: its own profile, linking to its Cloud tab, where it is changed. */
function OwnProfileRow({ app, overview }: { app: AppAssignment; overview: VmProfilesOverview }) {
  return (
    <SettingRow
      label={app.name}
      hint="In no group: its own profile"
      control={<ProfileChip overview={overview} profileId={app.vm_profile_id} to={`/apps/${app.id}?tab=cloud`} changeOn={`${app.name}'s Cloud tab`} />}
    />
  )
}

const SPACES =
  "How many cloud workspaces each person in a group may keep, their default one included, and the profiles they may pick for the others. A group's own profile is always one of them."

/** Each group's spaces: how many each person may keep, and the profiles they may pick. Saved as each changes. */
function SpacesSection({ orgId, overview }: { orgId: string; overview: VmProfilesOverview }) {
  // With no group there is nobody to give a space; the Groups section already says so.
  if (overview.groups.length === 0) return null
  return (
    <DetailSection title="Spaces" count={overview.groups.length} description={SPACES}>
      {overview.groups.map((group) => (
        // Keyed by the stored limit too, so the field starts again from what the server holds.
        <GroupSpacesSetting key={`${group.id}:${group.max_spaces ?? 1}`} orgId={orgId} group={group} overview={overview} />
      ))}
    </DetailSection>
  )
}

/** Another organisation's: its groups and apps with their pickers, since their pages are not this admin's to open. */
function OtherOrgSections({ orgId, overview }: { orgId: string; overview: VmProfilesOverview }) {
  return (
    <>
      <DetailSection
        title="Groups"
        count={overview.groups.length}
        description="Everyone in a group gets its profile. Changes save at once and apply the next time each workspace starts or wakes."
      >
        {overview.groups.length === 0 && <p className="help-line">No groups yet.</p>}
        {overview.groups.map((group) => (
          <CloudProfileSetting
            key={group.id}
            orgId={orgId}
            kind="group"
            id={group.id}
            name={group.name}
            label={group.name}
            selectLabel={`Profile of ${group.name}`}
            hint={countOf(group.member_count, 'person', 'people')}
          />
        ))}
      </DetailSection>
      <SpacesSection orgId={orgId} overview={overview} />
      <DetailSection title="Apps" count={overview.apps.length}>
        {overview.apps.length === 0 && <p className="help-line">No apps yet.</p>}
        {overview.apps.map((app) =>
          app.group_id ? (
            <SettingRow
              key={app.id}
              label={app.name}
              hint={`From ${overview.groups.find((g) => g.id === app.group_id)?.name ?? 'its group'}`}
              control={<ProfileChip overview={overview} profileId={cloudProfileOf(app, overview)} />}
            />
          ) : (
            <CloudProfileSetting
              key={app.id}
              orgId={orgId}
              kind="app"
              id={app.id}
              name={app.name}
              label={app.name}
              selectLabel={`Profile of ${app.name}`}
              hint="In no group: its own profile"
            />
          ),
        )}
      </DetailSection>
    </>
  )
}

export function VmProfileAssignmentsPage({ frame }: { frame: PageFrame }) {
  useDocumentTitle(frame.title)
  const me = useMe()
  const [params] = useSearchParams()
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  // This organisation's own groups and apps have pages, where their profiles are changed.
  const own = !org || org === me.data?.org_id

  const overview = useVmProfiles(orgId)
  // Where igni runs for each group: a group whose people stay on their computers, with no apps in it, gets no workspace.
  const groups = useQuery({
    queryKey: ['groups'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
    enabled: own,
  })
  const modeOf = (groupId: string) => groups.data?.groups.find((g) => g.id === groupId)?.mode

  if (overview.isError) {
    return (
      <PageShell title={frame.title} tabs={frame.tabs}>
        <PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(overview.error, 'This page is not available to you.')} />
      </PageShell>
    )
  }

  const data = overview.data
  return (
    <PageShell title={frame.title} tabs={frame.tabs} subtitle={own ? `${RULE} ${WHERE}` : RULE}>
      {!data ? (
        <PageLoading />
      ) : !own ? (
        <OtherOrgSections orgId={orgId} overview={data} />
      ) : (
        <>
          <DetailSection title="Groups" count={data.groups.length} description="Everyone in a group gets its profile, and so does each app in it.">
            {data.groups.length === 0 && <p className="help-line">No groups yet.</p>}
            {data.groups.map((group) => (
              <GroupRow key={group.id} group={group} mode={modeOf(group.id)} overview={data} />
            ))}
          </DetailSection>

          <SpacesSection orgId={orgId} overview={data} />

          <DetailSection title="Apps" count={data.apps.length}>
            {data.apps.length === 0 && <p className="help-line">No apps yet.</p>}
            {data.apps.map((app) =>
              app.group_id ? <FromGroupRow key={app.id} app={app} overview={data} /> : <OwnProfileRow key={app.id} app={app} overview={data} />,
            )}
          </DetailSection>
        </>
      )}
    </PageShell>
  )
}
