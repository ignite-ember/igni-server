import type { ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { GroupExtension } from '../../types'
import { Banner } from '../../ui/Banner'
import { Callout } from '../../ui/Callout'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { Icon } from '../../ui/Icon'
import { PageEmpty } from '../../ui/PageEmpty'
import { PageLoading } from '../../ui/PageShell'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'
import { FromGroup, type AppGroupRef } from './FromGroup'
import { useAppExtensions } from './useAppExtensions'

/**
 * The app's extensions, as the group page's cards: its own switches, off
 * until switched on here whatever any group says — or, while the app is in
 * a group, that group's, read-only.
 */
export function AppExtensions({ appId, group, onFeedback }: { appId: string; group: AppGroupRef | null; onFeedback: OnFeedback }) {
  const extensions = useAppExtensions(appId, group)

  if (extensions.isError) return <Banner title="Could not load the extensions">Try refreshing the page.</Banner>
  if (extensions.isPending) return <PageLoading />

  const list = extensions.data.extensions
  return (
    <>
      {group && (
        <Callout>
          From <FromGroup group={group} />: the group&apos;s switches apply to this app while it is in the group.
        </Callout>
      )}
      {list.length === 0 ? (
        <PageEmpty
          icon="puzzle"
          title="No extensions to give"
          hint="An extension appears here once your organisation enables it under Extensions."
          action={
            <Link className="text-link" to="/extensions">
              Open Extensions
            </Link>
          }
        />
      ) : (
        <>
          <CardGrid label="Extensions">
            {list.map((extension) =>
              group ? (
                <ExtensionCard
                  key={extension.extension_id}
                  extension={extension}
                  whose={group.name}
                  control={<Switch label={extension.name} checked={extension.enabled} disabled onChange={() => {}} />}
                />
              ) : (
                <OwnExtensionCard key={extension.extension_id} appId={appId} extension={extension} onFeedback={onFeedback} />
              ),
            )}
          </CardGrid>
          {!group && (
            <p className="help-line">
              Only extensions your organisation approved are listed. An approved extension reaches this app only once you switch it on here. Groups&apos;
              switches do not apply to apps.
            </p>
          )}
        </>
      )}
    </>
  )
}

/** One extension as the group page's card, with whatever switch it gets. */
function ExtensionCard({ extension, whose, control }: { extension: GroupExtension; whose: string; control: ReactNode }) {
  return (
    <Card
      name={extension.name}
      tile={<Icon name="puzzle" />}
      description={extension.description || undefined}
      actions={control}
      meta={[
        extension.enabled ? `On for ${whose}` : `Off for ${whose}`,
        <a key="url" className="text-link" href={extension.service_url} target="_blank" rel="noopener noreferrer">
          {extension.service_url}
        </a>,
      ]}
    />
  )
}

/** The app's own switch for one extension: saves as it changes, and a refusal goes to the page's banner. */
function OwnExtensionCard({ appId, extension, onFeedback }: { appId: string; extension: GroupExtension; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const setEnabled = useMutation({
    mutationFn: (enabled: boolean) => client.put(`/portal/apps/${appId}/extensions/${extension.extension_id}`, { enabled }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app-extensions', appId] })
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  return (
    <ExtensionCard
      extension={extension}
      whose="this app"
      control={
        <Switch label={extension.name} checked={extension.enabled} disabled={setEnabled.isPending} saved={saved} onChange={(on) => setEnabled.mutate(on)} />
      }
    />
  )
}
