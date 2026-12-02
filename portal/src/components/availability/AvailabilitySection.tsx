/** An "Available to" section: every organisation or chosen ones, saved with its own button. */

import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { DeploymentOrg } from '../../types'
import { Button } from '../../ui/Button'
import { DetailSection } from '../../ui/DetailSection'
import type { OrganisationChoiceValue } from './availableTo'
import { OrganisationChoice } from './OrganisationChoice'

export function AvailabilitySection({
  saved,
  onSave,
  footer,
}: {
  saved: OrganisationChoiceValue
  /** Saves the choice; rejects with the reason when refused. */
  onSave: (value: OrganisationChoiceValue) => Promise<unknown>
  footer: ReactNode
}) {
  const [draft, setDraft] = useState<OrganisationChoiceValue>(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
  })
  const changed =
    draft.available_to !== saved.available_to ||
    (draft.available_to === 'chosen' && [...draft.org_ids].sort().join() !== [...saved.org_ids].sort().join())

  async function save() {
    setBusy(true)
    setError(null)
    try {
      await onSave(draft)
    } catch (err) {
      setError(refusalOf(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DetailSection title="Available to" footer={<span className="help-line">{footer}</span>}>
      <OrganisationChoice legend="Available to" value={draft} orgs={orgs.data ?? []} onChange={setDraft} disabled={busy} />
      {error && (
        <p className="ui-error" role="alert">
          {error}
        </p>
      )}
      <div>
        <Button variant="primary" disabled={!changed || busy} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </DetailSection>
  )
}
