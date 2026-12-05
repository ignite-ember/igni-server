/**
 * Activity & compliance › Retention › Hold: a legal hold on a former
 * member's workspace, or a discarded app's, with the reason kept beside it
 * (a case number, say). Nothing of theirs is deleted while it stands. A
 * super admin's `?org=` stays on the way back.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { ErasureList } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { formatDay } from '../ui/dates'
import { Field } from '../ui/Field'
import { Textarea } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

export function HoldPage() {
  const { kind = '', producerId = '' } = useParams<{ kind: string; producerId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const me = useMe()
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  const back = `/compliance?tab=retention${org ? `&org=${encodeURIComponent(org)}` : ''}`
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)

  const list = useQuery({
    queryKey: ['erasures', orgId],
    queryFn: () => client.get<ErasureList>(`/portal/orgs/${orgId}/erasures`).then((r) => r.data),
    enabled: !!orgId,
  })
  const row = list.data?.erasures.find((e) => e.producer.kind === kind && e.producer.id === producerId)
  const name = row?.name ?? row?.producer.id ?? 'this workspace'
  const title = row ? `Hold ${name}` : 'Hold'
  useDocumentTitle(title)

  const hold = useMutation({
    mutationFn: (why: string) =>
      client.put(
        kind === 'app' ? `/portal/orgs/${orgId}/legal-holds/apps/${producerId}` : `/portal/orgs/${orgId}/legal-holds/${producerId}`,
        { reason: why },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      void queryClient.invalidateQueries({ queryKey: ['legal-holds', orgId] })
      toast({ title: 'On hold', body: `Nothing of ${name}'s is deleted while the hold stands.` })
      navigate(back)
    },
    onError: (err) => setError(refusalOf(err, 'The hold was not placed. Try again.')),
  })

  const shell = (children: React.ReactNode) => (
    <PageShell
      title={title}
      subtitle="Nothing of theirs is deleted while the hold stands. Use it for litigation or an investigation."
      crumbs={[{ label: 'Activity & compliance', to: '/compliance' }, { label: 'Retention', to: back }, { label: title }]}
      onEscape={() => navigate(back)}
    >
      {children}
    </PageShell>
  )

  if (list.isError) return shell(<PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(list.error, 'This page is not available to you.')} />)
  if (!list.data) return shell(<PageLoading label="Loading the schedule…" />)
  if (!row || kind === 'space') {
    return shell(<Banner title="Nothing to hold here.">There is no workspace with this address scheduled for deletion.</Banner>)
  }
  if (row.state !== 'scheduled') {
    return shell(
      <Banner title={row.state === 'held' ? `${name} is already on hold.` : `${name} is no longer waiting to be deleted.`}>
        Back on Retention, its row says where it stands.
      </Banner>,
    )
  }

  return shell(
    <form
      className="form-stack"
      noValidate
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault()
        if (hold.isPending) return
        const why = reason.trim()
        if (!why) return setError('Say why, for the record.')
        setError(null)
        hold.mutate(why)
      }}
    >
      {row.erase_at && <p className="help-line" style={{ margin: 0 }}>It is due to be deleted on {formatDay(row.erase_at)}. A hold keeps it until the hold is released.</p>}
      <Field label="Why" hint="Kept with the hold, e.g. a case number." error={error}>
        <Textarea
          value={reason}
          maxLength={2000}
          rows={4}
          autoFocus
          onChange={(e) => {
            setReason(e.target.value)
            setError(null)
          }}
        />
      </Field>
      <div className="form-actions">
        <Link className="button button--secondary" to={back}>
          Cancel
        </Link>
        <Button type="submit" variant="primary" busy={hold.isPending}>
          Hold
        </Button>
      </div>
    </form>,
  )
}
