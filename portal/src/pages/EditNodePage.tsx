/**
 * One of the organisation's model connections, in two tabs. Models: every
 * model found on it, switched on or off, each opening its own page.
 * Connection: the server itself (address, models, sign-in), the defaults
 * its models take, serving, whether it is on, and removal.
 *
 * The connection saves whole (`pinnedNodeUpdateOf`) when focus leaves a
 * section, so an address and its key never land half-applied. A
 * connection that registered itself, or one in the server's config, cannot
 * be changed from a browser — `GET /portal/inference/nodes/{id}` answers
 * 404 for them — so the page says where it is defined instead, and lists
 * its models for the organisation's usage budget on each.
 */

import { useRef, useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { ServedModelBudgets } from '../components/budgets/ServedModelBudgets'
import { methodsOf, SECRET_STORED, useAuthMethods } from '../components/inference/auth'
import { CloudBackendFields } from '../components/inference/CloudBackendFields'
import { CONNECTION_STATE, formatAge, occupancy, problemOf, SOURCE_DETAIL } from '../components/inference/display'
import { connectionName, CONNECTIONS_BACK, INFERENCE_STATUS_KEY, SERVER_BACK } from '../components/inference/fleet'
import { nodeKey } from '../components/inference/modelSettings'
import { useOverviewOrgs } from '../components/inference/useOverviewOrgs'
import { DefaultsSection } from '../components/inference/DefaultsSection'
import { isCloud, KINDS } from '../components/inference/kinds'
import { ModelsTab } from '../components/inference/ModelsTab'
import { useViewedOrg } from '../components/inference/useViewedOrg'
import { draftOf, draftProblem, type NodeDraft, pinnedNodeUpdateOf } from '../components/inference/nodeDraft'
import { RemoveConnectionDialog } from '../components/inference/RemoveConnectionDialog'
import { managesConnection, scopeOf } from '../components/inference/scope'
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
import { HeaderTabs } from '../ui/HeaderTabs'
import { PasswordInput, TextInput } from '../ui/inputs'
import { Meter } from '../ui/Meter'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SavedTick } from '../ui/SavedTick'
import { SettingRow } from '../ui/SettingRow'
import { StatusChip } from '../ui/StatusChip'
import { Switch } from '../ui/Switch'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useTabParam } from '../ui/useTabParam'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

const TABS = ['models', 'connection'] as const

export function EditNodePage() {
  const { nodeId = '' } = useParams<{ nodeId: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const superAdmin = me.data?.is_super_admin === true
  const [tab, setTab] = useTabParam(TABS, 'models')
  const org = useViewedOrg()
  const orgs = useOverviewOrgs(org.orgId)

  const live = useQuery({
    queryKey: org.statusKey,
    queryFn: () => client.get<InferenceStatus>('/portal/inference', { params: org.params }).then((r) => r.data),
    refetchInterval: 10_000,
    enabled: org.ready,
  })
  const node = live.data?.nodes.find((n) => n.id === nodeId)

  const stored = useQuery<PinnedNode>({
    queryKey: nodeKey(nodeId, org.orgId),
    queryFn: () =>
      client.get<PinnedNode>(`/portal/inference/nodes/${encodeURIComponent(nodeId)}`, { params: org.params }).then((r) => r.data),
    retry: false,
    enabled: org.ready,
  })
  const definedElsewhere = isAxiosError(stored.error) && stored.error.response?.status === 404

  const kind = stored.data?.kind ?? node?.kind
  const state = node ? CONNECTION_STATE[node.health.state] : null
  const owner = stored.data ?? node
  const own = owner ? scopeOf(owner) === 'organization' : false
  const canManage = owner ? managesConnection(owner, me.data) : superAdmin
  const back = org.orgId ? SERVER_BACK : CONNECTIONS_BACK
  // The name it was added under, never the id the server gave it — not even while it loads.
  const name = owner ? connectionName(owner) : live.isPending || stored.isPending ? 'Connection' : nodeId
  useDocumentTitle(name)
  const orgName = org.orgId
    ? (orgs.data?.find((o) => o.org_id === org.orgId)?.name ?? org.orgId)
    : (me.data?.org_display_name ?? me.data?.organizations?.find((o) => o.id === me.data?.org_id)?.display_name)
  const subtitle = [kind ? KINDS[kind].label : null, stored.data && orgName ? `In ${orgName}` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <PageShell
      title={name}
      crumbs={[{ label: back.label, to: back.to }, { label: name }]}
      onEscape={() => navigate(back.to)}
      serverScope={!own}
      subtitle={subtitle || undefined}
      tabs={
        stored.data && (
          <HeaderTabs
            label="Connection sections"
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'models', label: 'Models' },
              { value: 'connection', label: 'Connection' },
            ]}
          />
        )
      }
      below={
        state && (
          <div className="chip-row">
            <StatusChip status={state.status}>{state.word}</StatusChip>
            {node?.drain && <Chip tone="faint">Not serving</Chip>}
          </div>
        )
      }
    >
      {(live.isPending || stored.isPending) && <PageLoading label="Loading the connection…" />}

      {live.isError && <Banner title="Could not load what it is doing">{refusalOf(live.error)}</Banner>}

      {stored.data && tab === 'models' && (
        <ModelsTab node={stored.data} canManage={canManage} />
      )}

      {stored.data && tab === 'connection' && (
        <>
          {node && <LiveSection node={node} />}
          {canManage ? (
            <NodeForm key={nodeId} node={stored.data} live={node} own={own} superAdmin={superAdmin} back={back.to} />
          ) : (
            <ServerFacts node={stored.data} />
          )}
          <DefaultsSection key={nodeId} node={stored.data} canEdit={canManage} />
          {node && <ServingSection node={node} canManage={canManage} own={own} />}
          {canManage && <RemoveSection node={stored.data} live={node} own={own} back={back.to} />}
        </>
      )}

      {!stored.isPending && definedElsewhere && (
        <>
          {node && <LiveSection node={node} />}
          {node && <ServingSection node={node} canManage={canManage} own={own} />}
          <Callout>
            This connection cannot be changed here. {node ? SOURCE_DETAIL[node.source] : 'It was not added from the portal.'}{' '}
            You can still stop it serving above.
          </Callout>
          {node && <ServedModelBudgets node={node} link={org.link} />}
        </>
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

/** What someone who may not change the connection is told of it. */
function ServerFacts({ node }: { node: PinnedNode }) {
  return (
    <DetailSection title="Server">
      <Callout>Only your organisation&apos;s admins can change this connection.</Callout>
      <dl className="facts">
        <Fact term="Name">{connectionName(node)}</Fact>
        <Fact term="Kind">{KINDS[node.kind].label}</Fact>
        {node.base_url && (
          <Fact term="Address">
            <span className="mono">{node.base_url}</span>
          </Fact>
        )}
      </dl>
    </DetailSection>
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
  const org = useViewedOrg()
  const [asking, setAsking] = useState(false)
  const [saved, flash] = useSavedFlash()
  const setServing = useMutation({
    mutationFn: (serving: boolean) =>
      serving
        ? client.delete(`/portal/inference/nodes/${node.id}/drain`, { params: org.params })
        : client.post(`/portal/inference/nodes/${node.id}/drain`, {}, { params: org.params }),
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
 * The connection itself, for its owner: where it is and what it serves
 * (Server), how it signs in (Access), and whether it is on at all. Each
 * section saves the whole connection when focus leaves it. Initialised from
 * props rather than an effect, so a refetch never discards what is typed.
 */
function NodeForm({
  node,
  own,
  superAdmin,
}: {
  node: PinnedNode
  live: NodeStatus | undefined
  /** One organisation's own connection. */
  own: boolean
  superAdmin: boolean
  back: string
}) {
  const queryClient = useQueryClient()
  const org = useViewedOrg()
  const table = useAuthMethods()
  const [draft, setDraft] = useState<NodeDraft>(() => draftOf(node))
  const [error, setError] = useState<string | null>(null)
  const [where, setWhere] = useState<Section | null>(null)
  const [saved, flash] = useSavedFlash()
  const [confirmOff, setConfirmOff] = useState(false)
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
    mutationFn: (next: NodeDraft) =>
      client.patch(`/portal/inference/nodes/${encodeURIComponent(node.node_id)}`, pinnedNodeUpdateOf(next, method), {
        params: org.params,
      }),
    onSuccess: async (_, sent) => {
      // A secret goes once; blank from now on keeps what was stored.
      lastSent.current = JSON.stringify(pinnedNodeUpdateOf(withoutSecrets(sent), method))
      setDraft(withoutSecrets)
      flash()
      await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      await queryClient.invalidateQueries({ queryKey: nodeKey(node.node_id, org.orgId) })
    },
    onError: (err) => {
      lastSent.current = null
      setError(refusalOf(err, 'Not saved.'))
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
  const editAndSave = (change: Partial<NodeDraft>, at: Section) => {
    const next = { ...draft, ...change }
    setDraft(next)
    commit(next, at)
  }
  const errorAt = (at: Section) =>
    error && where === at ? (
      <p className="ui-error" role="alert">
        {error}
      </p>
    ) : null
  const savesOnLeave = (at: Section, children: ReactNode) => (
    <div
      className="form-stack"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) commit(draft, at)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') commit(draft, at)
      }}
    >
      {children}
    </div>
  )

  return (
    <>
      {cloud && table.isError && (
        <Banner title="How this provider signs in could not be loaded">
          The server&apos;s list of sign-in methods did not load, so this connection cannot be saved. Reload to try again.
        </Banner>
      )}

      <DetailSection title="Server" actions={<SavedTick shown={saved && where === 'server'} />} description="Where it is and which models it offers. Saves when you leave this section.">
        <dl className="facts">
          <Fact term="Name">{connectionName(node)}</Fact>
          <Fact term="Kind">{KINDS[node.kind].label}</Fact>
        </dl>
        {savesOnLeave(
          'server',
          cloud ? (
            <CloudBackendFields draft={draft} methods={methods} onChange={edit} secretStored={secretStored} part="server" />
          ) : (
            <GpuNodeServerFields draft={draft} onChange={edit} />
          ),
        )}
        {errorAt('server')}
      </DetailSection>

      <DetailSection title="Access" actions={<SavedTick shown={saved && where === 'access'} />} description="How igni signs in to it. Saves when you leave this section.">
        {savesOnLeave(
          'access',
          cloud ? (
            <CloudBackendFields draft={draft} methods={methods} onChange={edit} secretStored={secretStored} part="access" />
          ) : (
            <Field label="API key" hint="Sent as a bearer token. It is never shown again, so leaving this blank keeps whatever is stored.">
              <PasswordInput
                value={draft.apiKey}
                onChange={(e) => edit({ apiKey: e.currentTarget.value })}
                placeholder={node.has_api_key ? SECRET_STORED : 'None set'}
              />
            </Field>
          ),
        )}
        {errorAt('access')}
      </DetailSection>

      <DetailSection title="Enabled">
        <SettingRow
          label="Enabled"
          hint="Off takes it out of routing entirely. For a short stop, before maintenance say, use Serving, which records who and when."
          saved={saved && where === 'enabled'}
          control={
            <Switch
              label="Enabled"
              checked={draft.enabled}
              disabled={save.isPending}
              onChange={(enabled) => (enabled ? editAndSave({ enabled }, 'enabled') : setConfirmOff(true))}
            />
          }
        />
        {errorAt('enabled')}
      </DetailSection>

      {confirmOff && (
        <ConfirmDialog
          danger
          title={`Turn ${connectionName(node)} off?`}
          confirmLabel="Turn off"
          onConfirm={() => {
            setConfirmOff(false)
            editAndSave({ enabled: false }, 'enabled')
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
    </>
  )
}

/** Removing the connection, for its owner. */
function RemoveSection({ node, live, own, back }: { node: PinnedNode; live: NodeStatus | undefined; own: boolean; back: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const org = useViewedOrg()
  const toast = useToast()
  const [removing, setRemoving] = useState(false)
  const removeRef = useRef<HTMLButtonElement>(null)
  const remove = useMutation({
    mutationFn: () => client.delete(`/portal/inference/nodes/${encodeURIComponent(node.node_id)}`, { params: org.params }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
      toast({ title: `${connectionName(node)} removed`, body: 'No organisation sends requests to it any more.' })
      navigate(back)
    },
  })
  return (
    <DetailSection
      title="Remove connection"
      description={`${own ? 'Your organisation stops' : 'Every organisation stops'} getting answers from it. The machine or service itself is untouched.`}
    >
      <div>
        <Button ref={removeRef} variant="danger" onClick={() => setRemoving(true)}>
          Remove {connectionName(node)}
        </Button>
      </div>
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
    </DetailSection>
  )
}

/** Where on the page a save started, so its tick and its error show there. */
type Section = 'server' | 'access' | 'enabled'

function withoutSecrets(d: NodeDraft): NodeDraft {
  return { ...d, apiKey: '', auth: { ...d.auth, secret: '' } }
}

/** Your own server's address and models: what a cloud's server fields are to a cloud. */
function GpuNodeServerFields({ draft, onChange }: { draft: NodeDraft; onChange: (change: Partial<NodeDraft>) => void }) {
  return (
    <>
      <Field label="Address" hint="Where igni sends requests, including the /v1 path if the server serves one.">
        <TextInput value={draft.baseUrl} onChange={(e) => onChange({ baseUrl: e.currentTarget.value })} />
      </Field>
      <Field
        label="Models"
        hint="Comma-separated, each exactly as the server knows it: a mistyped one does not error, it simply never matches a request. On a LoRA server list the adapters too. Each organisation switches on the ones it uses."
      >
        <TextInput value={draft.modelsText} onChange={(e) => onChange({ modelsText: e.currentTarget.value })} />
      </Field>
    </>
  )
}

export default EditNodePage
