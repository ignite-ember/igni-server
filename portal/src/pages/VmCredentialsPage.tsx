import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { OrgAppList, TeamMemberList, UserMe, VmCredential } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatDay, formatRelative } from '../ui/dates'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

/**
 * The credentials producers' VMs hold of their own. Each rotates on every
 * use and stops after 90 days unused; revoking one stops its VM getting
 * tokens until the person signs in again or an admin re-issues the app's.
 * Yours, or — for an org admin — the organisation's people's and apps'.
 */
export function VmCredentialsPage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Background access')
  const queryClient = useQueryClient()
  const toast = useToast()
  const [revoking, setRevoking] = useState<VmCredential | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const isAdmin = me.data?.role === 'admin'
  const credentials = useQuery({
    queryKey: ['vm-credentials'],
    queryFn: () => client.get<{ credentials: VmCredential[] }>('/portal/vm-credentials').then((r) => r.data.credentials),
  })
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
    enabled: isAdmin,
  })
  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => client.get<OrgAppList>('/portal/apps').then((r) => r.data),
    enabled: isAdmin,
  })
  const revoke = useMutation({
    mutationFn: (credentialId: string) => client.delete(`/portal/vm-credentials/${credentialId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vm-credentials'] })
      setRevoking(null)
      toast({ title: 'Background access revoked' })
    },
  })

  const nameOf = (credential: VmCredential): string => {
    if (credential.producer.kind === 'app') {
      const app = apps.data?.apps.find((a) => a.app_id === credential.producer.id)
      return `App: ${app?.name ?? credential.producer.id}`
    }
    if (credential.producer.id === me.data?.user_id) return 'You'
    const person = team.data?.members.find((m) => m.user_id === credential.producer.id)
    return person?.full_name || person?.email || credential.producer.id
  }

  const list = credentials.data ?? []

  return (
    <PageShell
      title={frame?.title ?? 'Background access'}
      tabs={frame?.tabs}
      subtitle={
        isAdmin
          ? 'Lets an assistant keep working while nobody is signed in, for example for scheduled tasks. Unused access ends after 90 days, and you can revoke it at any time.'
          : 'Lets your assistant keep working while you are signed out, for example for scheduled tasks. Unused access ends after 90 days.'
      }
    >
      {credentials.isError && <Banner title="Could not load background access">{refusalOf(credentials.error)}</Banner>}

      {list.length === 0 && !credentials.isLoading ? (
        <PageEmpty
          title="No background access yet"
          hint="Nothing here yet. This is normal until someone uses scheduled tasks or an app runs in the cloud: a person's cloud workspace gets access when they sign in through the cloud, an app's when an admin turns on the cloud for it."
        />
      ) : (
        <CardGrid label="Background access">
          {list.map((c) => (
            <Card
              key={c.credential_id}
              name={nameOf(c)}
              tile={<Icon name={c.producer.kind === 'app' ? 'grid' : 'person'} />}
              description={c.producer.kind === 'app' ? "The app's cloud workspace" : 'Their cloud workspace'}
              chips={c.awaiting_pickup ? <Chip tone="attention">waiting for its VM</Chip> : <Chip>In use</Chip>}
              meta={[
                c.last_used_at ? `Used ${formatRelative(c.last_used_at)}` : 'Not used yet',
                `Ends if unused on ${formatDay(c.idle_expires_at)}`,
              ]}
              actions={<Button variant="icon" size="sm" label={`Revoke the credential of ${nameOf(c)}`} icon={<Icon name="trash" />} onClick={() => setRevoking(c)} />}
            />
          ))}
        </CardGrid>
      )}

      {revoking && (
        <ConfirmDialog
          title={`Revoke background access for ${nameOf(revoking)}?`}
          consequence={
            revoking.producer.kind === 'app'
              ? 'The app stops working in the cloud until an admin turns the cloud on for it again.'
              : `Scheduled tasks for ${nameOf(revoking)} stop until they sign in again.`
          }
          confirmLabel="Revoke"
          danger
          busy={revoke.isPending}
          error={revoke.isError ? refusalOf(revoke.error) : undefined}
          onCancel={() => setRevoking(null)}
          onConfirm={() => revoke.mutate(revoking.credential_id)}
        />
      )}
    </PageShell>
  )
}
