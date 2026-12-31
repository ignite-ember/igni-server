/** The organisation's own secrets, the earliest level: every cloud workspace gets the normal ones. */

import type { ReactNode } from 'react'

import { PageShell } from '../../../ui/PageShell'
import { SecretsSection } from '../../secrets/SecretsSection'

export function OrganisationSecretsTab({ frame, orgId, search }: { frame: { title: string; tabs: ReactNode }; orgId: string; search: string }) {
  return (
    <PageShell title={frame.title} tabs={frame.tabs}>
      <SecretsSection
        path={`/portal/orgs/${orgId}/secrets`}
        pagesAt="/cloud-workspaces/secrets"
        search={search}
        who="Agents in every cloud workspace of the organisation get these as environment variables in their shell commands. A profile's, group's, app's or person's own secret of the same name replaces one, unless you lock it."
        lockable
      />
    </PageShell>
  )
}
