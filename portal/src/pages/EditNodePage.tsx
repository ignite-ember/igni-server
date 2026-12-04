/**
 * One model connection's page, in the app's detail layout: what it is doing
 * now, whether it serves, and — for one added here — its settings, which
 * save as you leave them with an inline "Saved".
 *
 * A connection is saved whole (`pinnedNodeUpdateOf`), so an address and its
 * key, or a method and its secret, never land half-applied: the settings
 * section saves when focus leaves it, and only once what it holds would be
 * accepted. A connection that registered itself, or one in the server's
 * config, cannot be changed from a browser — `GET /portal/inference/nodes/{id}`
 * answers 404 for them — so the page says where it is defined instead.
 * Stopping and resuming routing works for every connection however it
 * arrived (F117).
 */

import { useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { methodsOf, SECRET_STORED, useAuthMethods } from '../components/inference/auth'
import { CloudBackendFields } from '../components/inference/CloudBackendFields'
import { CONNECTION_STATE, formatAge, occupancy, problemOf, SOURCE_DETAIL } from '../components/inference/display'
import { connectionName, INFERENCE_STATUS_KEY } from '../components/inference/fleet'
import { isCloud, KINDS } from '../components/inference/kinds'
import { ModelSettingsTable } from '../components/inference/ModelSettingsTable'
import {
  connectionDefaultsOf,
  draftOf,
  draftProblem,
  MAX_OUTPUT_HINT,
  MODELS_TABLE_HINT,
  type ModelSettingsDraft,
  type NodeDraft,
  pinnedNodeUpdateOf,
  servedModels,
  withModelSetting,
} from '../components/inference/nodeDraft'
import { RemoveConnectionDialog } from '../components/inference/RemoveConnectionDialog'
import { ConnectionAvailabilitySection } from '../components/inference/ConnectionAvailabilitySection'
import { managesConnection, scopeOf, SCOPE_WORD } from '../components/inference/scope'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus, NodeStatus, PinnedNode } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { PasswordInput, TextInput } from '../ui/inputs'
import { Meter } from '../ui/Meter'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SavedTick } from '../ui/SavedTick'
import { SettingRow } from '../ui/SettingRow'
import { StatusChip } from '../ui/StatusChip'
import { Switch } from '../ui/Switch'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

/** Where a connection's page leads back to: the server's list, or the organisation's own Models page. */
function backOf(own: boolean, superAdmin: boolean): { to: string; label: string } {
  return own && !superAdmin ? { to: '/models', label: 'Models' } : { to: '/inference', label: 'Model connections' }
}

export function EditNodePage() {
  const { nodeId = '' } = useParams<{ nodeId: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const superAdmin = me.data?.is_super_admin === true

  const live = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
    refetchInterval: 10_000,
  })
  const node = live.data?.nodes.find((n) => n.id === nodeId)

  const stored = useQuery<PinnedNode>({
    queryKey: ['inference-node', nodeId],
    queryFn: () => client.get<PinnedNode>(`/portal/inference/nodes/${nodeId}`).then((r) => r.data),
    retry: false,
  })
  const definedElsewhere = isAxiosError(stored.error) && stored.error.response?.status === 404

  const kind = stored.data?.kind ?? node?.kind
  const state = node ? CONNECTION_STATE[node.health.state] : null
  const owner = stored.data ?? node
  const own = owner ? scopeOf(owner) === 'organization' : false
  const canManage = owner ? managesConnection(owner, me.data) : superAdmin
  const back = backOf(own, superAdmin)
  // The name it was added under, never the id the server gave it — not even while it loads.
  const name = owner ? connectionName(owner) : live.isPending || stored.isPending ? 'Connection' : nodeId
  useDocumentTitle(name)

  return (
    <PageShell
      title={name}
      crumbs={[{ label: back.label, to: back.to }, { label: name }]}
      onEscape={() => navigate(back.to)}
      serverScope={!own}
      subtitle={kind ? KINDS[kind].label : undefined}
      below={
        state && (
          <div className="chip-row">
            <StatusChip status={state.status}>{state.word}</StatusChip>
            {node?.drain && <Chip tone="faint">Not serving</Chip>}
            {owner?.scope !== undefined && !superAdmin && <Chip tone="faint">{SCOPE_WORD[scopeOf(owner)]}</Chip>}
          </div>
        )
      }
    >
      {(live.isPending || stored.isPending) && <PageLoading label="Loading the connection…" />}

      {live.isError && <Banner title="Could not load what it is doing">{refusalOf(live.error)}</Banner>}

      {node && <LiveSection node={node} />}
      {node && <ServingSection node={node} canManage={canManage} own={own} />}

      {stored.data && canManage && (
        <NodeForm key={nodeId} node={stored.data} live={node} own={own} superAdmin={superAdmin} back={back.to} />
      )}
      {stored.data && superAdmin && !own && <ConnectionAvailabilitySection key={`reach:${nodeId}`} node={stored.data} />}
      {stored.data && !canManage && (
        <Callout>
          {stored.data.available_to === 'chosen'
            ? 'Shared with your organisation and others the super admin chose, so only a super admin can change it.'
            : 'Shared with every organisation on this server, so only a super admin can change it.'}
        </Callout>
      )}
      {stored.data && !canManage && <ModelsSection draft={draftOf(stored.data)} />}

      {!stored.isPending && definedElsewhere && (
        <Callout>
          This connection cannot be changed here. {node ? SOURCE_DETAIL[node.source] : 'It was not added from the portal.'} You
          can still stop it serving above.
        </Callout>
      )}
      {stored.isError && !definedElsewhere && (
        <Banner title="The connection could not be loaded">{refusalOf(stored.error, 'Reload to try again.')}</Banner>
      )}
      {live.data && !node && !stored.data && !stored.isPending && (
        <p className="help-line">There is no connection called {nodeId} on this server.</p>
      )}
    </PageShell>
  )
}

/** What the connection is doing now: why it fails, how busy it is, what it reported. */
function LiveSection({ node }: { node: NodeStatus }) {
  const m = node.metrics
  const problem = problemOf(node)
  return (
    <DetailSection title="Now">
      {problem && <p className="card-problem">{problem}</p>}
      <div className="meter-grid">
        <Meter
          label="Sent by igni"
          readout={`${node.in_flight} of ${node.max_concurrent}`}
          ratio={occupancy(node.in_flight, node.max_concurrent)}
          caption="Requests igni has running here. It cannot see other users of this server."
        />
        {m?.running != null && (
          <Meter
            label="Running on the server"
            readout={`${m.running} of ${node.max_concurrent}`}
            ratio={occupancy(m.running, node.max_concurrent)}
            tone={m.running === node.in_flight ? undefined : 'attention'}
            caption={m.running === node.in_flight ? 'Agrees with igni’s count.' : 'Differs from igni’s count, so something else uses this server.'}
          />
        )}
        {m?.kv_cache_percent != null && (
          <Meter
            label="Memory for conversations"
            readout={`${m.kv_cache_percent}%`}
            ratio={m.kv_cache_percent / 100}
            caption="The KV cache. Older conversations are dropped as it fills."
          />
        )}
        {m?.prefix_cache_hit_percent != null && (
          <Meter
            label="Reused work"
            readout={`${m.prefix_cache_hit_percent}%`}
            ratio={m.prefix_cache_hit_percent / 100}
            tone="ok"
            caption="Requests that reused a cached start of a conversation."
          />
        )}
      </div>
      <dl className="facts" style={{ marginTop: 'var(--space-8)' }}>
        <Fact term="Address">
          <span className="mono" title={node.base_url}>
            {node.base_url}
          </span>
        </Fact>
        <Fact term="Models">{node.models.join(', ')}</Fact>
        {node.health.latency_ms != null && <Fact term="Answers in">{Math.round(node.health.latency_ms)} ms</Fact>}
        {m?.waiting != null && (
          <Fact term="Waiting on the server">
            {m.waiting === 0 ? 'Nothing' : `${countOf(m.waiting, 'request')}, piling up where igni cannot balance them`}
          </Fact>
        )}
        {m?.preemptions != null && <Fact term="Redone for lack of memory">{`${m.preemptions} since it started`}</Fact>}
        {!m && !isCloud(node.kind) && <Fact term="Its own numbers">None published (not vLLM, or /metrics is not exposed)</Fact>}
        {node.source === 'registered' && node.last_seen_seconds_ago != null && (
          <Fact term="Last checked in">{formatAge(node.last_seen_seconds_ago)}</Fact>
        )}
        <Fact term="Where it is set">{SOURCE_DETAIL[node.source]}</Fact>
        {node.multimodal && <Fact term="Images">Accepted</Fact>}
      </dl>
    </DetailSection>
  )
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt>{term}</dt>
      <dd>{children}</dd>
    </>
  )
}

/**
 * Stop or resume routing, whatever the connection's source: this changes
 * routing, not the definition. Stopping affects every organisation, so it
 * asks first; resuming does not.
 */
function ServingSection({ node, canManage, own }: { node: NodeStatus; canManage: boolean; own: boolean }) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [saved, flash] = useSavedFlash()
  const setServing = useMutation({
    mutationFn: (serving: boolean) =>
      serving ? client.delete(`/portal/inference/nodes/${node.id}/drain`) : client.post(`/portal/inference/nodes/${node.id}/drain`, {}),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      setAsking(false)
      flash()
    },
  })
  const serving = node.drain === null
  const hint = node.drain
    ? `Stopped by ${node.drain.by_email ?? node.drain.by}, ${formatRelative(node.drain.at)}${node.drain.reason ? `: ${node.drain.reason}` : ''}.`
    : 'Running requests finish; new ones stop at once when you switch it off.'
  return (
    <DetailSection title="Serving">
      <SettingRow
        label="Send requests here"
        hint={<span title={node.drain ? formatExact(node.drain.at) : undefined}>{hint}</span>}
        saved={saved}
        error={setServing.isError && !asking ? refusalOf(setServing.error, serving ? 'Could not stop it serving.' : 'Could not resume it.') : undefined}
        control={
          canManage ? (
            <Switch
              label={serving ? `Stop serving ${connectionName(node)}` : `Resume ${connectionName(node)}`}
              checked={serving}
              disabled={setServing.isPending}
              onChange={(next) => (next ? setServing.mutate(true) : setAsking(true))}
            />
          ) : (
            <span className="small muted">{serving ? 'On' : 'Off'}</span>
          )
        }
      />
      {asking && (
        <ConfirmDialog
          title={`Stop sending requests to ${connectionName(node)}?`}
          confirmLabel="Stop serving"
          busy={setServing.isPending}
          error={setServing.isError ? refusalOf(setServing.error, 'Could not stop it serving.') : undefined}
          onConfirm={() => setServing.mutate(false)}
          onCancel={() => setAsking(false)}
          consequence={
            <p>
              {own
                ? 'Your organisation’s requests go to its other connections, then the shared ones, instead.'
                : "Every organisation's requests go to the other connections instead."}{' '}
              {node.in_flight > 0 ? `${countOf(node.in_flight, 'request')} running now will finish.` : 'Nothing is running on it now.'} It
              stays listed, and the switch turns it back on.
            </p>
          }
        />
      )}
    </DetailSection>
  )
}

/**
 * The settings of a connection added here, initialised from props rather
 * than seeded by an effect, so a refetch never discards what is being typed.
 */
function NodeForm({
  node,
  live,
  own,
  superAdmin,
  back,
}: {
  node: PinnedNode
  live: NodeStatus | undefined
  /** One organisation's own connection. */
  own: boolean
  superAdmin: boolean
  back: string
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const table = useAuthMethods()
  const [draft, setDraft] = useState<NodeDraft>(() => draftOf(node))
  const [error, setError] = useState<string | null>(null)
  const [where, setWhere] = useState<Section | null>(null)
  const [saved, flash] = useSavedFlash()
  const [confirmOff, setConfirmOff] = useState(false)
  const [removing, setRemoving] = useState(false)
  const removeRef = useRef<HTMLButtonElement>(null)
  const lastSent = useRef<string | null>(null)

  const cloud = isCloud(node.kind)
  // An organisation admin's own connection signs in with its own credentials; the stored method stays offered.
  const methods = methodsOf(table.data, node.kind).filter(
    (m) => superAdmin || !own || !m.server_identity || m.method === node.auth,
  )
  const method = methods.find((m) => m.method === draft.auth.method)
  // Only the stored method's secret can be kept by leaving the field blank;
  // a newly chosen method has none stored yet.
  const secretStored = draft.auth.method === node.auth && (method?.secret === 'api_key' ? node.has_api_key : node.has_credential)

  const save = useMutation({
    mutationFn: (next: NodeDraft) => client.patch(`/portal/inference/nodes/${node.node_id}`, pinnedNodeUpdateOf(next, method)),
    onSuccess: async (_, sent) => {
      // A secret goes once; blank from now on keeps what was stored.
      lastSent.current = JSON.stringify(pinnedNodeUpdateOf(withoutSecrets(sent), method))
      setDraft(withoutSecrets)
      flash()
      await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      await queryClient.invalidateQueries({ queryKey: ['inference-node', node.node_id] })
    },
    onError: (err) => {
      lastSent.current = null
      setError(refusalOf(err, 'Not saved.'))
    },
  })

  const remove = useMutation({
    mutationFn: () => client.delete(`/portal/inference/nodes/${node.node_id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({ title: `${connectionName(node)} removed`, body: 'No organisation sends requests to it any more.' })
      navigate(back)
    },
  })

  /** Saves the whole connection when it differs from what is stored and would be accepted. */
  function commit(next: NodeDraft, at: Section) {
    if (cloud && !method) return
    const found = draftProblem(next, method, { adding: false, secretStored })
    setWhere(at)
    setError(found)
    if (found) return
    const body = JSON.stringify(pinnedNodeUpdateOf(next, method))
    lastSent.current ??= JSON.stringify(pinnedNodeUpdateOf(draftOf(node), method))
    if (body === lastSent.current) return
    lastSent.current = body
    save.mutate(next)
  }

  const edit = (change: Partial<NodeDraft>) => setDraft((d) => ({ ...d, ...change }))
  const editAndSave = (change: Partial<NodeDraft>, at: Section = 'capacity') => {
    const next = { ...draft, ...change }
    setDraft(next)
    commit(next, at)
  }
  const editModel = (model: string, change: Partial<ModelSettingsDraft>) => {
    const modelSettings = withModelSetting(draft.modelSettings, model, change)
    // A switch applies at once; a number when it is left.
    if ('enabled' in change || 'multimodal' in change) editAndSave({ modelSettings }, 'models')
    else edit({ modelSettings })
  }
  const errorAt = (at: Section) =>
    error && where === at ? (
      <p className="ui-error" role="alert">
        {error}
      </p>
    ) : null

  return (
    <>
      {cloud && table.isError && (
        <Banner title="How this provider signs in could not be loaded">
          The server&apos;s list of sign-in methods did not load, so this connection cannot be saved. Reload to try again.
        </Banner>
      )}

      <DetailSection title="Connection" actions={<SavedTick shown={saved && where === 'connection'} />} description="Saves when you leave this section.">
        <div
          className="form-stack"
          onBlur={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(draft, 'connection')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') commit(draft, 'connection')
          }}
        >
          {cloud ? (
            <CloudBackendFields draft={draft} methods={methods} onChange={edit} secretStored={secretStored} />
          ) : (
            <GpuNodeEditFields draft={draft} node={node} onChange={edit} />
          )}
        </div>
        {errorAt('connection')}
      </DetailSection>

      <DetailSection title="Capacity">
        <CountRow initial={draft.maxConcurrent} saved={saved && where === 'capacity'} onCommit={(maxConcurrent) => editAndSave({ maxConcurrent })} />
        <MaxOutputRow initial={draft.maxOutputTokens} onCommit={(maxOutputTokens) => editAndSave({ maxOutputTokens })} />
        <SettingRow
          label="Accepts images"
          hint="Send it requests that include pictures. The default for each of its models."
          control={<Switch label="Accepts images" checked={draft.multimodal} disabled={save.isPending} onChange={(multimodal) => editAndSave({ multimodal })} />}
        />
        <SettingRow
          label="Enabled"
          hint="Off takes it out of routing entirely. For a short stop, before maintenance say, use Serving above, which records who and when."
          control={
            <Switch
              label="Enabled"
              checked={draft.enabled}
              disabled={save.isPending}
              onChange={(enabled) => (enabled ? editAndSave({ enabled }) : setConfirmOff(true))}
            />
          }
        />
        {errorAt('capacity')}
      </DetailSection>

      <ModelsSection
        draft={draft}
        saved={saved && where === 'models'}
        disabled={save.isPending}
        onChange={editModel}
        onCommit={() => commit(draft, 'models')}
        error={errorAt('models')}
      />

      <DetailSection
        title="Remove connection"
        description={`${own ? 'Your organisation stops' : 'Every organisation stops'} getting answers from it. The machine or service itself is untouched.`}
      >
        <div>
          <Button ref={removeRef} variant="danger" onClick={() => setRemoving(true)}>
            Remove {connectionName(node)}
          </Button>
        </div>
      </DetailSection>

      {confirmOff && (
        <ConfirmDialog
          danger
          title={`Turn ${connectionName(node)} off?`}
          confirmLabel="Turn off"
          onConfirm={() => {
            setConfirmOff(false)
            editAndSave({ enabled: false })
          }}
          onCancel={() => setConfirmOff(false)}
          consequence={
            <p>
              {own ? 'Your organisation gets no answers' : 'No organisation on this server gets answers'} from it until it is
              turned back on here.
            </p>
          }
        />
      )}
      {removing && (
        <RemoveConnectionDialog
          name={connectionName(node)}
          inFlight={live?.in_flight ?? 0}
          own={own}
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error, 'Could not remove the connection.') : null}
          onConfirm={() => remove.mutate()}
          onCancel={() => setRemoving(false)}
          returnFocusRef={removeRef}
        />
      )}
    </>
  )
}

/** Where on the page a save started, so its tick and its error show there. */
type Section = 'connection' | 'capacity' | 'models'

/** Each model the connection serves, with its own settings: editable, or read-only without *onChange*. */
function ModelsSection({
  draft,
  saved = false,
  disabled,
  onChange,
  onCommit,
  error,
}: {
  draft: NodeDraft
  saved?: boolean
  disabled?: boolean
  onChange?: (model: string, change: Partial<ModelSettingsDraft>) => void
  onCommit?: () => void
  error?: ReactNode
}) {
  const models = servedModels(draft, false)
  if (models.length === 0) return null
  return (
    <DetailSection title="Models" actions={<SavedTick shown={saved} />} description={MODELS_TABLE_HINT}>
      <ModelSettingsTable
        models={models}
        settings={draft.modelSettings}
        defaults={connectionDefaultsOf(draft)}
        onChange={onChange}
        onCommit={onCommit}
        disabled={disabled}
      />
      {error}
    </DetailSection>
  )
}

function withoutSecrets(d: NodeDraft): NodeDraft {
  return { ...d, apiKey: '', auth: { ...d.auth, secret: '' } }
}

function CountRow({ initial, saved, onCommit }: { initial: number; saved: boolean; onCommit: (value: number) => void }) {
  const [value, setValue] = useState(String(initial))
  const valid = Number.isInteger(Number(value)) && Number(value) > 0
  const commit = () => {
    if (valid && Number(value) !== initial) onCommit(Number(value))
  }
  return (
    <SettingRow
      label="Requests at a time"
      hint="How many requests igni has running here at once. It cannot see other users of the same server."
      saved={saved}
      error={valid ? undefined : 'Enter a whole number of at least 1.'}
      control={
        <TextInput
          type="number"
          min={1}
          aria-label="Requests at a time"
          value={value}
          style={{ width: 120 }}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
      }
    />
  )
}

function MaxOutputRow({ initial, onCommit }: { initial: string; onCommit: (value: string) => void }) {
  const [value, setValue] = useState(initial)
  const text = value.trim()
  const valid = !text || (Number.isInteger(Number(text)) && Number(text) > 0)
  const commit = () => {
    if (valid && text !== initial) onCommit(text)
  }
  return (
    <SettingRow
      label="Max output tokens"
      hint={MAX_OUTPUT_HINT}
      error={valid ? undefined : 'Enter a whole number of at least 1, or leave it blank.'}
      control={
        <TextInput
          type="number"
          min={1}
          aria-label="Max output tokens"
          value={value}
          style={{ width: 120 }}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commit()
          }}
        />
      }
    />
  )
}

/** Your own server's address, models and key: what a cloud's fields are to a cloud. */
function GpuNodeEditFields({ draft, node, onChange }: { draft: NodeDraft; node: PinnedNode; onChange: (change: Partial<NodeDraft>) => void }) {
  return (
    <>
      <Field label="Address" hint="Where igni sends requests, including the /v1 path if the server serves one.">
        <TextInput value={draft.baseUrl} onChange={(e) => onChange({ baseUrl: e.currentTarget.value })} />
      </Field>
      <Field
        label="Models"
        hint="Comma-separated, each exactly as the server knows it: a mistyped one does not error, it simply never matches a request. On a LoRA server list the adapters too."
      >
        <TextInput value={draft.modelsText} onChange={(e) => onChange({ modelsText: e.currentTarget.value })} />
      </Field>
      <Field label="API key" hint="Sent as a bearer token. It is never shown again, so leaving this blank keeps whatever is stored.">
        <PasswordInput
          value={draft.apiKey}
          onChange={(e) => onChange({ apiKey: e.currentTarget.value })}
          placeholder={node.has_api_key ? SECRET_STORED : 'None set'}
        />
      </Field>
    </>
  )
}

export default EditNodePage
