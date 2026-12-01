import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { BackendKind, NodeProbeResult } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Select, TextInput } from '../../ui/inputs'
import { useToast } from '../../ui/useToast'
import { defaultAuth, methodsOf, useAuthMethods } from './auth'
import { CloudBackendFields } from './CloudBackendFields'
import { INFERENCE_STATUS_KEY } from './fleet'
import { GpuNodeFields } from './GpuNodeFields'
import { isCloud, KINDS } from './kinds'
import { draftProblem, EMPTY_DRAFT, type NodeDraft, pinnedNodeOf } from './nodeDraft'

/**
 * Add a connection: the customer's own GPU server, or a cloud's model
 * service, with the provider as the first choice. The providers and how
 * they sign in come from the server's own table; until it has loaded only
 * an own server can be added, and if it cannot load the dialog says so
 * rather than quietly offering less. Add is never greyed out: pressing it
 * says what is missing.
 */
export function NodeDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const table = useAuthMethods()
  const [draft, setDraft] = useState<NodeDraft>(EMPTY_DRAFT)
  const [probe, setProbe] = useState<NodeProbeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const edit = (change: Partial<NodeDraft>) => setDraft((current) => ({ ...current, ...change }))
  const methods = methodsOf(table.data, draft.kind)
  const method = methods.find((m) => m.method === draft.auth.method)

  const kinds: BackendKind[] = table.data?.map((row) => row.kind) ?? ['openai']
  const problem = draftProblem(draft, method, { adding: true, probe })

  function chooseKind(value: string) {
    const kind = kinds.find((k) => k === value)
    if (!kind) return
    // A new provider starts from its own default method, keeping only the name.
    setDraft({ ...EMPTY_DRAFT, kind, nodeId: draft.nodeId, auth: defaultAuth(methodsOf(table.data, kind)) })
    setProbe(null)
  }

  const add = useMutation({
    mutationFn: () => client.post('/portal/inference/nodes', pinnedNodeOf(draft, method)).then((r) => r.data),
    onMutate: () => setError(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({ title: `${draft.nodeId} added`, body: 'igni starts sending requests to it once it answers.' })
      onClose()
    },
    onError: (err) => setError(refusalOf(err, 'Could not add the connection.')),
  })

  return (
    <Dialog
      title="Add a model connection"
      onClose={onClose}
      busy={add.isPending}
      onSubmit={() => {
        setTried(true)
        if (problem === null) add.mutate()
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={add.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={add.isPending}>
            Add connection
          </Button>
        </>
      }
    >
      {error && <Banner title="Could not add the connection">{error}</Banner>}
      {table.isError && (
        <Banner title="Cloud providers are unavailable">
          The server&apos;s list of providers and how they sign in did not load, so only your own GPU server can be added.
          Reload to try again.
        </Banner>
      )}

      <Field label="Provider" hint={table.isLoading ? 'Loading the cloud providers…' : undefined}>
        <Select value={draft.kind} onChange={(e) => chooseKind(e.target.value)}>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {KINDS[kind].label}
            </option>
          ))}
        </Select>
      </Field>

      {isCloud(draft.kind) ? (
        <CloudBackendFields draft={draft} methods={methods} onChange={edit} />
      ) : (
        <GpuNodeFields draft={draft} probe={probe} onChange={edit} onProbe={setProbe} onError={setError} />
      )}

      {/* Not behind the check: a server that is not up yet can still be set up. */}
      <Field label="Name" hint="Unique on this server. Shown on its card and used to track its load.">
        <TextInput value={draft.nodeId} onChange={(e) => edit({ nodeId: e.target.value })} />
      </Field>

      <Field
        label="Requests at a time"
        hint="For your own server, roughly vLLM's --max-num-seqs; for a cloud, the most this server should send it at once."
      >
        <TextInput
          type="number"
          min={1}
          value={String(draft.maxConcurrent)}
          onChange={(e) => edit({ maxConcurrent: Number(e.target.value) || 1 })}
          style={{ width: 120 }}
        />
      </Field>

      <label className="ui-check">
        <input type="checkbox" checked={draft.multimodal} onChange={(e) => edit({ multimodal: e.target.checked })} />
        <span>Accepts images</span>
      </label>

      {tried && problem && (
        <p className="ui-error" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  )
}
