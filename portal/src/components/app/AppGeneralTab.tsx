import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import type { OrgApp, VmProfilesOverview } from '../../types'
import { formatDay } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { countOf } from '../../utils/plural'
import { AppApprovals } from './AppApprovals'
import { AppUserModes } from './AppUserModes'
import { AppGroup } from './AppGroup'
import { AppLegalHold } from './AppLegalHold'
import { cloudProfileOf, profileLabel } from '../profiles/assignments'
import { groupOf } from './appSetup'
import type { OnFeedback } from './feedback'
import { FromGroup } from './FromGroup'
import { useAppExtensions } from './useAppExtensions'
import { useAppHold } from './useAppHold'

/**
 * The app itself, laid out like a group's General tab: what it gets at a
 * glance, linking to the tab that changes each, then its group and a legal
 * hold.
 */
export function AppGeneralTab({
  app,
  orgId,
  tabHref,
  onFeedback,
}: {
  app: OrgApp
  orgId: string
  /** The address of another tab of this page. */
  tabHref: (tab: 'cloud' | 'extensions') => string
  onFeedback: OnFeedback
}) {
  const group = groupOf(app)
  const extensions = useAppExtensions(app.app_id, group)
  const profiles = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const hold = useAppHold(orgId, app.app_id)

  const profileName = profiles.data ? profileLabel(profiles.data, cloudProfileOf(app, profiles.data)) : '…'
  const switchedOn = extensions.data?.extensions.filter((e) => e.enabled).length

  return (
    <>
      <DetailSection title="At a glance">
        <dl className="facts">
          <dt>Group</dt>
          <dd>{group ? <FromGroup group={group} /> : 'None: its own setup'}</dd>
          <dt>Cloud workspace</dt>
          <dd>
            <Link className="text-link" to={tabHref('cloud')}>
              {profileName}
            </Link>
          </dd>
          <dt>Extensions</dt>
          <dd>
            <Link className="text-link" to={tabHref('extensions')}>
              {switchedOn === undefined ? '…' : switchedOn === 0 ? 'None switched on' : `${countOf(switchedOn, 'extension')} switched on`}
            </Link>
          </dd>
          <dt>Legal hold</dt>
          <dd>{hold ? `Held since ${formatDay(hold.placed_at)}` : 'None'}</dd>
        </dl>
      </DetailSection>

      <DetailSection title="Group">
        <AppGroup app={app} onFeedback={onFeedback} />
      </DetailSection>

      <DetailSection title="Approvals">
        <AppApprovals app={app} onFeedback={onFeedback} />
        <AppUserModes app={app} onFeedback={onFeedback} />
      </DetailSection>

      <AppLegalHold appId={app.app_id} appName={app.name} orgId={orgId} onFeedback={onFeedback} />
    </>
  )
}
