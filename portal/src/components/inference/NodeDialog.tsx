import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { BackendKind, DeploymentOrg, NodeProbeResult } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Select, TextInput } from '../../ui/inputs'
import { useToast } from '../../ui/useToast'
import type { OrganisationChoiceValue } from '../availability/availableTo'
import { OrganisationChoice } from '../availability/OrganisationChoice'
import { defaultAuth, methodsOf, useAuthMethods } from './auth'
import { CloudBackendFields } from './CloudBackendFields'
import { INFERENCE_STATUS_KEY } from './fleet'
import { GpuNodeFields } from './GpuNodeFields'
import { isCloud, KINDS } from './kinds'
import { ModelSettingsTable } from './ModelSettingsTable'
import {
  connectionDefaultsOf,
  draftProblem,
  EMPTY_DRAFT,
  MAX_OUTPUT_HINT,
  MODELS_TABLE_HINT,
  type NodeDraft,
  pinnedNodeOf,
  servedModels,
  withModelSetting,
} from './nodeDraft'

/**
 * Add a connection: the customer's own GPU server, or a cloud's model
 * service, with the provider as the first choice. The providers and how
 * they sign in come from the server's own table; until it has loaded only
 * an own server can be added, and if it cannot load the dialog says so
 * rather than quietly offering less. Add is never greyed out: pressing it
 * says what is missing.
 *
 * For an organisation's own connection the methods that sign as the server
 * itself are not offered: the organisation brings its own key or credential.
 */
export function NodeDialog({ onClose, forOrganisation = false }: { onClose: () => void; forOrganisation?: boolean }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const table = useAuthMethods()
  const [draft, setDraft] = useState<NodeDraft>(EMPTY_DRAFT)
  const [probe, setProbe] = useState<NodeProbeResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tried, setTried] = useState(false)
  const [reach, setReach] = useState<OrganisationChoiceValue>({ available_to: 'all', org_ids: [] })
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: !forOrganisation,
  })
  const edit = (change: Partial<NodeDraft>) => setDraft((current) => ({ ...current, ...change }))
  const offered = (kind: BackendKind) => methodsOf(table.data, kind).filter((m) => !(forOrganisation && m.server_identity))
  const methods = offered(draft.kind)
  const method = methods.find((m) => m.method === draft.auth.method)

  const kinds: BackendKind[] = table.data?.map((row) => row.kind) ?? ['openai']
  const problem = draftProblem(draft, method, { adding: true, probe })
  const served = servedModels(draft, true)

  function chooseKind(value: string) {
    const kind = kinds.find((k) => k === value)
    if (!kind) return
    // A new provider starts from its own default method, keeping only the name.
    setDraft({ ...EMPTY_DRAFT, kind, nodeId: draft.nodeId, auth: defaultAuth(offered(kind)) })
    setProbe(null)
  }

  const add = useMutation({
    mutationFn: () =>
      client
        .post('/portal/inference/nodes', {
          ...pinnedNodeOf(draft, method),
          ...(!forOrganisation && reach.available_to === 'chosen' ? { available_to: 'chosen', org_ids: reach.org_ids } : {}),
        })
        .then((r) => r.data),
    onMutate: () => setError(null),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({
        title: `${draft.nodeId} added`,
        body: forOrganisation
          ? 'Your organisation’s requests go to it first once it answers.'
          : 'igni starts sending requests to it once it answers.',
      })
      onClose()
    },
    onError: (err) => setError(refusalOf(err, 'Could not add the connection.')),
  })

  return (
    <Dialog
      title={forOrganisation ? 'Add a connection for this organisation' : 'Add a model connection'}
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
      {forOrganisation && (
        <p className="help-line">
          Only your organisation sees it and sends requests to it, before the shared connections. It signs in with your own key
          or credential.
        </p>
      )}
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
      <Field
        label="Name"
        hint={
          forOrganisation
            ? 'Unique among your organisation’s connections. Shown on its card.'
            : 'Unique among the shared connections. Shown on its card.'
        }
      >
        <TextInput value={draft.nodeId} onChange={(e) => edit({ nodeId: e.target.value })} />
      </Field>

      <Field
        label="Requests at a time"
        hint="For your own server, roughly vLLM's --max-num-seqs; for a cloud, the most this server should send it at once. The default for each of its models."
      >
        <TextInput
          type="number"
          min={1}
          value={String(draft.maxConcurrent)}
          onChange={(e) => edit({ maxConcurrent: Number(e.target.value) || 1 })}
          style={{ width: 120 }}
        />
      </Field>

      <Field label="Max output tokens" hint={MAX_OUTPUT_HINT}>
        <TextInput
          type="number"
          min={1}
          value={draft.maxOutputTokens}
          onChange={(e) => edit({ maxOutputTokens: e.target.value })}
          style={{ width: 120 }}
        />
      </Field>

      <label className="ui-check">
        <input type="checkbox" checked={draft.multimodal} onChange={(e) => edit({ multimodal: e.target.checked })} />
        <span>Accepts images</span>
      </label>

      {served.length > 0 && (
        <div className="ui-field">
          <span className="ui-label">Models</span>
          <p className="ui-hint">{MODELS_TABLE_HINT}</p>
          <ModelSettingsTable
            models={served}
            settings={draft.modelSettings}
            defaults={connectionDefaultsOf(draft)}
            onChange={(model, change) => edit({ modelSettings: withModelSetting(draft.modelSettings, model, change) })}
          />
        </div>
      )}

      {!forOrganisation && (
        <div className="ui-field">
          <span className="ui-label">Available to</span>
          <OrganisationChoice legend="Available to" value={reach} orgs={orgs.data ?? []} onChange={setReach} />
          <p className="ui-hint">A shared connection serves every organisation unless you choose some.</p>
        </div>
      )}

      {tried && problem && (
        <p className="ui-error" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  )
}
