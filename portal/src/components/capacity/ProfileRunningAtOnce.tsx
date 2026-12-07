/**
 * A profile's page, outside its form: how many workspaces with this profile
 * may run at once, at most the organisation's limit. It saves alone and never
 * saves the profile again, so no workspace is set up anew for it.
 */

import { DetailSection } from '../../ui/DetailSection'
import { CapRow } from '../limits/CapRow'
import { ApplyNote } from './ApplyNote'
import { KEEP_RUNNING, PEOPLE_NOT_COUNTED } from './capacityText'
import { useProfileCapacity } from './useCapacity'
import './capacity.css'

export function ProfileRunningAtOnce({ orgId, profileId, usedByPeople }: { orgId: string; profileId: string; usedByPeople: boolean }) {
  const { read, save } = useProfileCapacity(orgId, profileId)
  const capacity = read.data
  if (!capacity) return null
  const limit = capacity.organisation.max_running
  const refusal = limit === null ? undefined : `At most ${limit}, the organisation's limit.`
  return (
    <DetailSection title="Running at once" description={KEEP_RUNNING}>
      <ApplyNote applied={capacity} />
      <CapRow
        label="Workspaces with this profile running at once"
        hint={
          <>
            {refusal ?? 'No organisation limit applies.'}
            {capacity.capped_by === 'organisation' && limit !== null && (
              <span className="capacity-capped" data-testid="profile-capped">
                {`${limit}, the organisation's limit, applies.`}
              </span>
            )}
            {usedByPeople && !capacity.organisation.count_people && (
              <span className="capacity-capped" data-testid="people-not-counted">
                {PEOPLE_NOT_COUNTED}
              </span>
            )}
          </>
        }
        initial={capacity.own.max_running}
        min={1}
        max={limit}
        aboveMessage={refusal}
        optional
        emptyLabel="No limit"
        onCommit={async (v) => {
          await save.mutateAsync({ max_running: v })
        }}
      />
    </DetailSection>
  )
}
