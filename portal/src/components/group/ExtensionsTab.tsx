import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupExtension, GroupExtensionList } from '../../types'
import { Banner } from '../../ui/Banner'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { Icon } from '../../ui/Icon'
import { PageEmpty } from '../../ui/PageEmpty'
import { PageLoading } from '../../ui/PageShell'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'

/** One approved extension as a card, with the switch that gives it to this group. */
function ExtensionCard({ groupId, extension }: { groupId: string; extension: GroupExtension }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const [error, setError] = useState<string | null>(null)
  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => client.put(`/portal/groups/${groupId}/extensions/${extension.extension_id}`, { enabled }),
    onSuccess: () => {
      setError(null)
      queryClient.invalidateQueries({ queryKey: ['group-extensions', groupId] })
      flash()
    },
    onError: (err: unknown) => setError(refusalOf(err, 'That did not change. Try again.')),
  })
  return (
    <Card
      name={extension.name}
      tile={<Icon name="puzzle" />}
      description={extension.description || undefined}
      problem={error}
      actions={
        <Switch
          label={extension.name}
          checked={extension.enabled}
          disabled={setEnabled.isPending}
          saved={saved}
          onChange={(next) => setEnabled.mutate(next)}
        />
      }
      meta={[
        extension.enabled ? 'On for this group' : 'Off for this group',
        <a key="url" className="text-link" href={extension.service_url} target="_blank" rel="noopener noreferrer">
          {extension.service_url}
        </a>,
      ]}
    />
  )
}

/**
 * Which approved extensions this group's people get. The server and the
 * organisation approving a service is trust; whether a group uses its extension is the
 * organisation admin's, and it is off until they switch it on. The Default
 * group can have extensions too: they are not part of what igni ships.
 */
export function ExtensionsTab({ groupId, isAdmin }: { groupId: string; isAdmin: boolean }) {
  const extensionsQuery = useQuery({
    queryKey: ['group-extensions', groupId],
    queryFn: () => client.get<GroupExtensionList>(`/portal/groups/${groupId}/extensions`).then((r) => r.data),
    enabled: isAdmin,
  })

  if (!isAdmin) {
    return <PageEmpty icon="puzzle" title="Admins choose a group’s extensions" hint="Only an organisation admin decides which extensions a group gets." />
  }
  if (extensionsQuery.isError) return <Banner title="Could not load the extensions">Try refreshing the page.</Banner>
  if (extensionsQuery.isPending) return <PageLoading />

  const extensions = extensionsQuery.data?.extensions ?? []
  if (extensions.length === 0) {
    return (
      <PageEmpty
        icon="puzzle"
        title="No extensions to give"
        hint="An extension appears here once your organisation approves it under Allowed extensions."
        action={
          <Link className="text-link" to="/extensions">
            Open Allowed extensions
          </Link>
        }
      />
    )
  }

  return (
    <>
      <CardGrid label="Extensions">
        {extensions.map((extension) => (
          <ExtensionCard key={extension.extension_id} groupId={groupId} extension={extension} />
        ))}
      </CardGrid>
      <p className="help-line">
        Only extensions your organisation approved are listed. An approved extension reaches nobody until you switch it on for a group. People in this group get the ones
        switched on here.
      </p>
    </>
  )
}
