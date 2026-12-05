/**
 * Activity & compliance › Data requests › New request: what the person asked
 * for, of three kinds — their data exported (GDPR Article 15), a former
 * member's workspace erased now (Article 17), or their address redacted from
 * stored records. The erasure and the redaction cannot be undone, so each
 * asks first and names who is affected; the redaction also wants the
 * address typed again. Each lands on Data requests, where the request is a
 * card. `?kind=` picks the kind; a super admin's `?org=` stays.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { addRedaction, startExport } from '../components/compliance/visitRequests'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { Erasure, ErasureList, ErasureResult } from '../types'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatDay } from '../ui/dates'
import { Field } from '../ui/Field'
import { Select, TextInput } from '../ui/inputs'
import { PageShell } from '../ui/PageShell'
import { RadioCards } from '../ui/RadioCards'
import { useToast } from '../ui/useToast'

type RequestKind = 'export' | 'erase' | 'redact'

const KIND_OPTIONS: { value: RequestKind; title: string; description: string }[] = [
  {
    value: 'export',
    title: "Export a person's data",
    description:
      'Everything this server holds about one address, as one document, with the context GDPR Article 15 asks for. Ready in moments, to download on Data requests.',
  },
  {
    value: 'erase',
    title: "Erase a former member's workspace",
    description:
      'Deletes a former member’s cloud workspace now, instead of at the end of the retention period: files, memory and saved states. GDPR Article 17. Cannot be undone.',
  },
  {
    value: 'redact',
    title: 'Redact a person from stored records',
    description:
      'Removes one address, the name beside it and their provider logins from the raw provider payloads igni keeps. Everyone else in the same events stays. Cannot be undone.',
  },
]

function kindOf(param: string | null): RequestKind {
  return param === 'erase' || param === 'redact' ? param : 'export'
}

export function NewDataRequestPage() {
  useDocumentTitle('New data request')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const me = useMe()
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  const back = `/compliance?tab=data-requests${org ? `&org=${encodeURIComponent(org)}` : ''}`
  const [kind, setKind] = useState<RequestKind>(kindOf(params.get('kind')))
  const [email, setEmail] = useState('')
  const [who, setWho] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ kind: 'erase'; row: Erasure } | { kind: 'redact'; email: string } | null>(null)

  const erasures = useQuery({
    queryKey: ['erasures', orgId],
    // The whole list, as Retention and Home keep it under the same key.
    queryFn: () => client.get<ErasureList>(`/portal/orgs/${orgId}/erasures`).then((r) => r.data),
    enabled: !!orgId,
  })
  const erasable = (erasures.data?.erasures ?? []).filter((e) => e.producer.kind === 'person' && e.state === 'scheduled')

  const redact = useMutation({
    mutationFn: (address: string) => client.post<ErasureResult>('/portal/erasure', { email: address }).then((r) => r.data),
    onSuccess: (result, address) => {
      addRedaction(address, result)
      toast({ title: 'Redacted', body: `${address} is out of the stored provider payloads.` })
      navigate(back)
    },
  })
  const erase = useMutation({
    mutationFn: (row: Erasure) => client.post(`/portal/orgs/${orgId}/members/${row.producer.id}/discard`, { incarnation: row.incarnation }),
    onSuccess: (_data, row) => {
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      toast({ title: 'Erasing now', body: `${row.name ?? 'Their'} workspace is being deleted in the background.` })
      navigate(back)
    },
  })

  const submit = () => {
    if (kind === 'erase') {
      const row = erasable.find((e) => `${e.producer.id}:${e.incarnation}` === who)
      if (!row) return setProblem('Choose whose workspace.')
      return setConfirm({ kind: 'erase', row })
    }
    const address = email.trim()
    if (!address) return setProblem('Enter the address the request is about.')
    if (kind === 'redact') return setConfirm({ kind: 'redact', email: address })
    startExport(address)
    toast({ title: 'Collecting the report', body: `Everything this server holds about ${address}. Its card says when it is ready to download.` })
    navigate(back)
  }

  return (
    <PageShell
      title="New data request"
      subtitle="What a person asked for: their data, or to be removed. Each request is listed on Data requests with where it stands."
      crumbs={[{ label: 'Activity & compliance', to: '/compliance' }, { label: 'Data requests', to: back }, { label: 'New request' }]}
      onEscape={() => navigate(back)}
    >
      <form
        className="form-stack"
        noValidate
        aria-label="New data request"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="ui-field">
          <span className="ui-label">What the person asked for</span>
          <RadioCards
            legend="What the person asked for"
            value={kind}
            options={KIND_OPTIONS}
            onChange={(next) => {
              setKind(next)
              setProblem(null)
            }}
          />
        </div>
        {kind === 'erase' ? (
          erasable.length === 0 ? (
            erasures.isFetched && (
              <p className="help-line" data-testid="nothing-to-erase">
                No former member’s workspace is waiting to be deleted. When someone leaves, theirs is kept for the
                retention period and can be erased early from here.
              </p>
            )
          ) : (
            <Field label="Whose workspace" error={problem}>
              <Select
                value={who}
                onChange={(e) => {
                  setWho(e.target.value)
                  setProblem(null)
                }}
              >
                <option value="">Choose…</option>
                {erasable.map((e) => (
                  <option key={`${e.producer.id}:${e.incarnation}`} value={`${e.producer.id}:${e.incarnation}`}>
                    {e.name ?? e.producer.id}
                  </option>
                ))}
              </Select>
            </Field>
          )
        ) : (
          <Field
            label="Email address"
            hint={kind === 'export' ? 'They may have no account here; the report is keyed on the address.' : 'You type it again before anything is changed.'}
            error={problem}
          >
            <TextInput
              type="email"
              value={email}
              placeholder="person@example.com"
              autoComplete="off"
              onChange={(e) => {
                setEmail(e.target.value)
                setProblem(null)
              }}
            />
          </Field>
        )}
        <div className="form-actions">
          <Link className="button button--secondary" to={back}>
            Cancel
          </Link>
          <Button type="submit" variant="primary" disabled={kind === 'erase' && erasable.length === 0}>
            {kind === 'export' ? 'Produce report' : 'Continue'}
          </Button>
        </div>
      </form>

      {confirm?.kind === 'erase' && (
        <ConfirmDialog
          danger
          title={`Erase ${confirm.row.name ?? 'this former member'}'s workspace now?`}
          confirmLabel="Erase now"
          busy={erase.isPending}
          error={erase.isError ? refusalOf(erase.error) : undefined}
          onCancel={() => {
            erase.reset()
            setConfirm(null)
          }}
          onConfirm={() => erase.mutate(confirm.row)}
          consequence={
            <>
              <p>
                Everything in {confirm.row.name ?? 'their'} cloud workspace (files, memory and saved states) is deleted in
                the background, instead of on {confirm.row.erase_at ? formatDay(confirm.row.erase_at) : 'its date'}. It cannot be recovered.
              </p>
              {confirm.row.exports > 0 && (
                <p>
                  <strong>An export of their data is pending or ready; erasing now ends the chance to take another.</strong>
                </p>
              )}
            </>
          }
        />
      )}

      {confirm?.kind === 'redact' && (
        <ConfirmDialog
          danger
          title={`Redact ${confirm.email} from stored records?`}
          confirmLabel="Redact"
          typeToConfirm={confirm.email}
          busy={redact.isPending}
          error={redact.isError ? refusalOf(redact.error) : undefined}
          onCancel={() => {
            redact.reset()
            setConfirm(null)
          }}
          onConfirm={() => redact.mutate(confirm.email)}
          consequence={
            <p>
              {confirm.email}, the name stored beside it and their known provider logins are removed from every raw provider
              payload igni keeps. Everyone else in the same events stays. This rewrites stored data and cannot be undone. A
              misspelt address redacts nobody and still reports success.
            </p>
          }
        />
      )}
    </PageShell>
  )
}
