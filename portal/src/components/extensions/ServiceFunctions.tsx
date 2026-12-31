/**
 * A service's functions in one organisation: what each reaches and whether
 * it is ready, a stop for all of them, and the further systems an admin lets
 * them reach. The service uploads them; nothing here changes their code.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { EndpointAddress, OrganisationFunction, OrganisationFunctions } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { Textarea } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { StatusChip } from '../../ui/StatusChip'
import { Switch } from '../../ui/Switch'
import { useToast } from '../../ui/useToast'
import { addressText, parseAddresses } from '../secrets/addresses'

const STATE = {
  uploaded: { status: 'off', label: 'Not prepared yet' },
  preparing: { status: 'off', label: 'Being prepared' },
  ready: { status: 'ok', label: 'Ready' },
  failed: { status: 'broken', label: 'Could not be prepared' },
} as const

/** `label: a, b`, or that there are none. */
function Listed({ label, items, none }: { label: string; items: string[]; none: string }) {
  return (
    <span>
      {items.length === 0 ? none : `${label}: `}
      {items.length > 0 && <span className="mono">{items.join(', ')}</span>}
      <br />
    </span>
  )
}

function FunctionRow({ fn, onDelete }: { fn: OrganisationFunction; onDelete: () => void }) {
  const state = STATE[fn.state]
  return (
    <SettingRow
      label={
        <>
          <span className="mono">{fn.name}</span> <StatusChip status={state.status}>{state.label}</StatusChip>
        </>
      }
      hint={
        <>
          {fn.reason && (
            <>
              <span className="ui-error">{fn.reason}</span>
              <br />
            </>
          )}
          <Listed label="Does" items={fn.handlers} none="" />
          <Listed label="Reaches" items={addressText(fn.addresses).split('\n').filter(Boolean)} none="Reaches no system." />
          <Listed label="Uses the sealed secrets" items={fn.secrets} none="Uses no secret." />
          <span title={formatExact(fn.uploaded_at)}>Uploaded {formatRelative(fn.uploaded_at)}</span> · version{' '}
          <span className="mono" title={fn.sha256}>
            {fn.sha256.slice(0, 12)}
          </span>
        </>
      }
      control={
        <Button size="sm" variant="danger" onClick={onDelete} aria-label={`Delete ${fn.name}, version ${fn.sha256.slice(0, 12)}`}>
          Delete
        </Button>
      }
    />
  )
}

/** The further addresses, edited as text and saved as one list. */
function FurtherAddresses({
  given,
  busy,
  error,
  onSave,
}: {
  given: EndpointAddress[]
  busy: boolean
  error: string | null
  onSave: (addresses: EndpointAddress[]) => void
}) {
  const saved = addressText(given)
  const [draft, setDraft] = useState<string | null>(null)
  const [wrong, setWrong] = useState<string | null>(null)
  const text = draft ?? saved
  const save = () => {
    const parsed = parseAddresses(text)
    if (parsed.wrong !== undefined) {
      setWrong(`“${parsed.wrong}” is not a host and a port, like db.example.com:5432.`)
      return
    }
    setWrong(null)
    onSave(parsed.addresses)
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
    >
      <Field
        label="Further addresses they may reach"
        hint="A function may reach the addresses its sealed secrets name, and these. One host and port per line. No wildcards."
        error={wrong ?? error}
      >
        <Textarea mono rows={3} spellCheck={false} value={text} onChange={(e) => setDraft(e.target.value)} />
      </Field>
      <Button type="submit" size="sm" variant="secondary" disabled={busy || text === saved}>
        Save addresses
      </Button>
    </form>
  )
}

export function ServiceFunctions({ orgId, clientId, service }: { orgId: string; clientId: string; service: string }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [deleting, setDeleting] = useState<OrganisationFunction | null>(null)
  const key = ['service-functions', orgId, clientId]
  const id = encodeURIComponent(clientId)
  const functions = useQuery({
    queryKey: key,
    queryFn: () => client.get<OrganisationFunctions>(`/portal/orgs/${orgId}/extensions/${id}/functions`).then((r) => r.data),
  })
  const reread = () => queryClient.invalidateQueries({ queryKey: key })
  const stop = useMutation({
    mutationFn: (stopped: boolean) => client.put(`/portal/orgs/${orgId}/extensions/${id}/functions/stopped`, { stopped }),
    onSuccess: (_data, stopped) => {
      void reread()
      toast({ title: stopped ? `${service}’s functions are stopped` : `${service}’s functions may run again` })
    },
    onError: (err: unknown) => toast({ title: 'Not changed', body: refusalOf(err, 'Try again.') }),
  })
  const allow = useMutation({
    mutationFn: (addresses: EndpointAddress[]) =>
      client.put(`/portal/orgs/${orgId}/extensions/${id}/functions/addresses`, { addresses }),
    onSuccess: async () => {
      await reread()
      toast({ title: 'Addresses saved' })
    },
  })
  const remove = useMutation({
    mutationFn: (sha256: string) => client.delete(`/portal/orgs/${orgId}/extensions/${id}/functions/${sha256}`),
    onSuccess: () => {
      setDeleting(null)
      void reread()
      toast({ title: 'Function deleted' })
    },
  })
  const data = functions.data

  return (
    <DetailSection
      title="Functions"
      count={data?.functions.length}
      description={`Programs ${service} uploaded, which run apart from every workspace. igni limits what they reach and does not review their code: ${service} does.`}
    >
      {functions.isError && <p className="ui-error">{refusalOf(functions.error, 'The functions could not be read.')}</p>}
      {data && (
        <>
          <SettingRow
            label="Stop all functions"
            hint="Ends those running now and starts none, until you turn this off."
            control={
              <Switch label="Stop all functions" checked={data.stopped} disabled={stop.isPending} onChange={(on) => stop.mutate(on)} />
            }
          />
          {data.functions.length === 0 && <p className="help-line">{service} has uploaded none yet.</p>}
          {data.functions.map((fn) => (
            <FunctionRow key={fn.sha256} fn={fn} onDelete={() => setDeleting(fn)} />
          ))}
          <FurtherAddresses
            key={addressText(data.addresses)}
            given={data.addresses}
            busy={allow.isPending}
            error={allow.isError ? refusalOf(allow.error, 'The addresses were not saved.') : null}
            onSave={(addresses) => allow.mutate(addresses)}
          />
        </>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          consequence={
            <p>
              No new call of this version starts. {service} can upload it again; to keep its functions from running, stop
              them all instead.
            </p>
          }
          confirmLabel="Delete"
          danger
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error, 'The function was not deleted. Try again.') : undefined}
          onCancel={() => {
            remove.reset()
            setDeleting(null)
          }}
          onConfirm={() => remove.mutate(deleting.sha256)}
        />
      )}
    </DetailSection>
  )
}
