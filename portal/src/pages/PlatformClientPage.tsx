import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { HeldUpdatePanel } from '../components/HeldUpdatePanel'
import { TheExtension } from '../components/extensions/ExtensionContents'
import { CLIENT_STATE } from '../components/extensions/modules'
import { ThumbprintSection } from '../components/extensions/ThumbprintSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useServiceDecision } from '../hooks/useServiceDecision'
import { clientPath, KIND_LABEL } from '../lib/registeredClients'
import type { RegisteredClientDetail, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'

const LIST = { label: 'Platform', to: '/platform' }

/**
 * One of the cloud's own components — Fleet's gateway or a node agent —
 * next to the thumbprint that says the registration is the component's
 * at all. An extension opened here, from an old link, is sent on to its
 * own page under Server › All extensions.
 */
export function PlatformClientPage() {
  const { clientId = '' } = useParams<{ clientId: string }>()
  const navigate = useNavigate()
  const { decide, request, dialog } = useServiceDecision({ onRemoved: () => navigate(LIST.to) })

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const detail = useQuery({
    queryKey: ['registered-client', clientId],
    queryFn: () => {
      // Written out whole, so the route check can match it.
      const id = encodeURIComponent(clientId)
      return client.get<RegisteredClientDetail>(`/portal/clients/${id}`).then((r) => r.data)
    },
    enabled: me.data?.is_super_admin === true && clientId !== '',
  })
  useDocumentTitle(detail.data ? detail.data.name : 'Component')

  const crumbs = [LIST, { label: detail.data?.name ?? 'Component' }]

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Component" crumbs={crumbs} serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }

  if (detail.isError) {
    const missing = (detail.error as { response?: { status?: number } }).response?.status === 404
    return (
      <PageShell title={missing ? 'No such component' : 'Component'} crumbs={crumbs} serverScope onEscape={() => navigate(LIST.to)}>
        {missing ? (
          <PageEmpty icon="stack" title="No such component" hint="It may have been removed. A component that is still running registers again when it next starts." />
        ) : (
          <Banner title="Could not load this component">{refusalOf(detail.error)}</Banner>
        )}
      </PageShell>
    )
  }

  if (!detail.data) return <PageLoading label="Loading the component…" />

  const registration = detail.data
  if (registration.kind !== 'platform') return <Navigate to={clientPath(registration)} replace />
  const state = CLIENT_STATE[registration.state]
  const pending = registration.state === 'pending'

  return (
    <PageShell
      title={registration.name}
      crumbs={crumbs}
      serverScope
      onEscape={() => navigate(LIST.to)}
      below={
        <div className="chip-row">
          <StatusChip status={state.status}>{state.word}</StatusChip>
          <Chip>{KIND_LABEL[registration.kind]}</Chip>
          {registration.held_version && <Chip tone="attention">Update asks for more: {registration.held_version}</Chip>}
        </div>
      }
      actions={
        <>
          {registration.state !== 'approved' && (
            <Button
              variant={pending ? 'primary' : 'secondary'}
              icon={<Icon name="check" />}
              onClick={() => request(registration, 'approve')}
              disabled={decide.isPending}
              aria-label={`Approve ${registration.name}`}
            >
              Approve
            </Button>
          )}
          {registration.state === 'approved' && (
            <Button variant="danger" onClick={() => request(registration, 'revoke')} disabled={decide.isPending} aria-label={`Revoke ${registration.name}`}>
              Revoke
            </Button>
          )}
          {registration.state !== 'approved' && (
            <Button variant="danger" onClick={() => request(registration, 'remove')} disabled={decide.isPending} aria-label={`Remove ${registration.name}`}>
              Remove
            </Button>
          )}
        </>
      }
    >
      {decide.isError && <Banner title="Not changed">{refusalOf(decide.error)}</Banner>}
      <ThumbprintSection registration={registration} />
      {registration.held_update && <HeldUpdatePanel held={registration.held_update} />}
      {registration.extension_detail ? (
        <TheExtension extension={registration.extension_detail} />
      ) : (
        <PageEmpty
          icon="box"
          title="Ships no extension"
          hint="A platform client, such as Fleet's gateway or a node agent, runs igni's own infrastructure and puts nothing on people's machines, so it has no extension to show."
        />
      )}
      {dialog}
    </PageShell>
  )
}
