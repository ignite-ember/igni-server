/** Where an extension is enabled, on its page for the super admin, with a Disable for each organisation. */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { EnabledOrganisation, OrganisationExtension, RegisteredClientDetail } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { useToast } from '../../ui/useToast'

function orgName(org: EnabledOrganisation): string {
  return org.display_name || org.slug
}

/**
 * The organisations that enabled it, each with a Disable that turns it off
 * there alone: the organisation's own decision, made for it by a super
 * admin, which its admins can undo. Revoking for the whole server is the
 * page's other decision.
 */
export function ServiceEnabledInSection({ registration }: { registration: RegisteredClientDetail }) {
  const enabled = registration.enabled_in ?? []
  const toast = useToast()
  const queryClient = useQueryClient()
  const [disabling, setDisabling] = useState<EnabledOrganisation | null>(null)
  const disable = useMutation({
    mutationFn: (org: EnabledOrganisation) => {
      // Written out whole, so the route check can match it.
      const id = encodeURIComponent(registration.client_id)
      return client.post<OrganisationExtension>(`/portal/orgs/${org.org_id}/extensions/${id}/revoke`).then((r) => r.data)
    },
    onSuccess: (_, org) => {
      setDisabling(null)
      toast({ title: `${registration.name} is disabled for ${orgName(org)}` })
      void queryClient.invalidateQueries({ queryKey: ['registered-client', registration.client_id] })
      void queryClient.invalidateQueries({ queryKey: ['registered-clients'] })
      void queryClient.invalidateQueries({ queryKey: ['org-extensions', org.org_id] })
    },
  })

  return (
    <DetailSection
      title="Enabled in"
      count={enabled.length}
      footer={
        <span className="help-line">
          Every organisation is offered it while it is approved for this server, and its admins enable it or leave it
          off. Disable turns it off in that organisation alone; revoking it for the whole server stops it in all of them.
        </span>
      }
    >
      {enabled.length > 0 ? (
        <div className="services-enabled-in" role="list" aria-label="Organisations it is enabled in">
          {enabled.map((org) => (
            <div key={org.org_id} role="listitem" aria-label={orgName(org)}>
              <SettingRow
                label={orgName(org)}
                hint={org.display_name && org.display_name !== org.slug ? org.slug : undefined}
                control={
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={disable.isPending}
                    aria-label={`Disable ${registration.name} for ${orgName(org)}`}
                    onClick={() => {
                      disable.reset()
                      setDisabling(org)
                    }}
                  >
                    Disable
                  </Button>
                }
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="help-line">No organisation has enabled it yet.</p>
      )}
      {disabling && (
        <ConfirmDialog
          title={`Disable ${registration.name} for ${orgName(disabling)}?`}
          consequence={
            <p>
              Its people lose it at once: tokens it holds for {orgName(disabling)} are refused, and their machines remove
              its extension the next time they look for updates. {orgName(disabling)}’s admins can enable it again; every
              other organisation keeps it.
            </p>
          }
          confirmLabel="Disable"
          danger
          busy={disable.isPending}
          error={disable.isError ? refusalOf(disable.error) : undefined}
          onCancel={() => setDisabling(null)}
          onConfirm={() => disable.mutate(disabling)}
        />
      )}
    </DetailSection>
  )
}
