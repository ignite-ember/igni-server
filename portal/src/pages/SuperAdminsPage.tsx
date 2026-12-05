/**
 * Who manages this whole server. Super admins create organisations, make
 * other super admins, and change server-wide settings. Adding one is a page
 * of its own; adding and removing both confirm; the last one cannot be removed.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { SuperAdmin, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { RankChip, RankPip } from '../components/people/Insignia'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'

function nameOf(admin: SuperAdmin): string {
  return admin.full_name || admin.email || admin.user_id
}

export function SuperAdminsPage() {
  useDocumentTitle('Super admins')
  const queryClient = useQueryClient()
  const [removing, setRemoving] = useState<SuperAdmin | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const admins = useQuery({
    queryKey: ['super-admins'],
    queryFn: () => client.get<SuperAdmin[]>('/portal/super-admins').then((r) => r.data),
    enabled: me.data?.is_super_admin === true,
  })
  const unmake = useMutation({
    mutationFn: (userId: string) => client.delete(`/portal/super-admins/${userId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['super-admins'] })
      setRemoving(null)
    },
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Super admins" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who manage this igni server." />
      </PageShell>
    )
  }

  const list = admins.data ?? []
  const onlyOne = list.length === 1

  const adminCard = (a: SuperAdmin) => (
    <Card
      key={a.user_id}
      name={nameOf(a)}
      description={a.full_name && a.email ? a.email : undefined}
      badge={<RankPip rank="super_admin" />}
      chips={
        <>
          <RankChip rank="super_admin" />
          {a.user_id === me.data?.user_id && <Chip>You</Chip>}
        </>
      }
      actions={
        <Button
          variant="icon"
          size="sm"
          label={`Remove ${a.email ?? a.user_id} as super admin`}
          title={onlyOne ? "The last super admin can't be removed" : undefined}
          disabled={onlyOne}
          icon={<Icon name="trash" />}
          onClick={() => setRemoving(a)}
        />
      }
    />
  )

  return (
    <PageShell
      title="Super admins"
      subtitle="They run the whole server: every organisation, the licence and extensions. Keep this to one or two people."
      serverScope
      actions={
        <Link className="button button--primary button--md" to="/super-admins/add">
          <Icon name="plus" />
          Add super admin
        </Link>
      }
    >
      {unmake.isError && (
        <Banner title="Not removed" onDismiss={() => unmake.reset()}>
          {refusalOf(unmake.error)}
        </Banner>
      )}
      {admins.isError && <Banner title="Could not load super admins">{refusalOf(admins.error)}</Banner>}

      {list.length > 0 && (
        <CardGrid label="People who manage this server">{list.map(adminCard)}</CardGrid>
      )}
      {admins.data && list.length === 0 && (
        <PageEmpty
          icon="crown"
          title="Nobody is listed"
          hint="This happens on a demo server signed in without an account (the auth bypass): its user is treated as a super admin but has no account row."
        />
      )}

      {removing && (
        <ConfirmDialog
          title={`Remove ${nameOf(removing)} as super admin?`}
          consequence="They keep their organisation role."
          confirmLabel="Remove"
          danger
          busy={unmake.isPending}
          onCancel={() => setRemoving(null)}
          onConfirm={() => unmake.mutate(removing.user_id)}
        />
      )}
    </PageShell>
  )
}
