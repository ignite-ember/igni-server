/**
 * One model on a connection, under Models & limits › the connection: its own
 * switches and limits, each empty one taking the connection's default.
 *
 * It saves as you edit, as the connection's page does — a switch at once, a
 * number when it is left or Enter is pressed — and sends only `models` and
 * `model_settings`: every other model's entry as stored, this model's
 * replaced (`modelUpdate`); a model found but not yet served is added.
 * Read-only for whoever may not change the connection.
 *
 * Below them, the organisation's usage budget on the model (by its name,
 * across every connection that serves it), for its admins and super admins
 * — on a connection set outside the portal too, whose own settings cannot
 * be changed here.
 */

import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { UsageBudgetSection } from '../components/budgets/UsageBudgetSection'
import { useBudgetOrg } from '../components/budgets/useModelBudgets'
import { modelCacheLine } from '../components/home/homeInsights'
import { UNAVAILABLE, useOneModelUsage, type Optional } from '../components/home/homeQueries'
import { SOURCE_DETAIL } from '../components/inference/display'
import { connectionName, connectionPath, CONNECTIONS_BACK, SERVER_BACK } from '../components/inference/fleet'
import {
  acceptsImages,
  concurrencyWords,
  contextLengthWords,
  foundModels,
  inheritedConcurrencyWords,
  inheritedMaxOutputOf,
  MAX_OUTPUT_REQUIRED,
  maxOutputOf,
  maxOutputPlaceholder,
  maxOutputWords,
  modelUpdate,
  needsMaxOutput,
  nodeKey,
  ownSettingsOf,
  servesClaude,
} from '../components/inference/modelSettings'
import { MAX_CONCURRENT_BOUND, MAX_OUTPUT_TOKENS_BOUND, modelRowProblem, type ModelSettingsDraft } from '../components/inference/nodeDraft'
import { managesConnection, scopeOf } from '../components/inference/scope'
import { useNodeSave } from '../components/inference/useNodeSave'
import { useViewedOrg } from '../components/inference/useViewedOrg'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus, ModelUsageResponse, PinnedNode } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { DetailSection } from '../ui/DetailSection'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { useSavedFlash } from '../ui/useSavedFlash'

export function ModelSettingsPage() {
  const { nodeId = '', model = '' } = useParams<{ nodeId: string; model: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const superAdmin = me.data?.is_super_admin === true
  const org = useViewedOrg()

  const live = useQuery({
    queryKey: org.statusKey,
    queryFn: () => client.get<InferenceStatus>('/portal/inference', { params: org.params }).then((r) => r.data),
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

  const owner = stored.data ?? node
  const own = owner ? scopeOf(owner) === 'organization' : false
  const canManage = owner ? managesConnection(owner, me.data) : superAdmin
  const back = org.orgId ? SERVER_BACK : CONNECTIONS_BACK
  const name = owner ? connectionName(owner) : live.isPending || stored.isPending ? 'Connection' : nodeId
  const toConnection = org.link(connectionPath(nodeId))
  const budgetOrg = useBudgetOrg()
  useDocumentTitle(model)
  const budget =
    budgetOrg.mayManage && budgetOrg.orgId ? <UsageBudgetSection orgId={budgetOrg.orgId} orgName={budgetOrg.name} model={model} /> : null
  // The organisation's own use: an org admin on their own organisation's page, never a viewed one.
  const seesOwnUse = me.data?.role === 'admin' && !org.orgId
  const claude = stored.data ? servesClaude(stored.data) : false
  const use = useOneModelUsage(model, seesOwnUse && claude)
  const cacheLine = seesOwnUse && claude ? cacheUseWords(use.data, use.isError) : null

  const shell = (children: ReactNode) => (
    <PageShell
      title={model}
      subtitle="What this connection does for this one model. Anything left empty takes the connection's default."
      crumbs={[{ label: back.label, to: back.to }, { label: name, to: toConnection }, { label: model }]}
      onEscape={() => navigate(toConnection)}
      serverScope={!own}
    >
      {children}
    </PageShell>
  )

  if (stored.isPending || (definedElsewhere && live.isPending)) return shell(<PageLoading label="Loading the model…" />)
  if (definedElsewhere) {
    return shell(
      node && node.models.includes(model) && budget ? (
        <>
          <Callout>
            This connection&apos;s own settings for the model cannot be changed here. {SOURCE_DETAIL[node.source]}
          </Callout>
          {budget}
        </>
      ) : node ? (
        <PageEmpty
          icon="lock"
          title="This connection's models cannot be set here"
          hint={SOURCE_DETAIL[node.source]}
          action={<BackLink to={toConnection} label={name} />}
        />
      ) : (
        <PageEmpty
          title={`There is no connection called ${nodeId} on this server`}
          action={<BackLink to={back.to} label={back.label} />}
        />
      ),
    )
  }
  if (!stored.data) return shell(<Banner title="The connection could not be loaded">{refusalOf(stored.error, 'Reload to try again.')}</Banner>)
  if (!foundModels(stored.data).includes(model)) {
    return shell(
      <PageEmpty
        title={`${name} has no model called ${model}`}
        hint="It may have been taken off the connection's models."
        action={<BackLink to={toConnection} label={name} />}
      />,
    )
  }

  return shell(
    <>
      {!canManage && <Callout>Only your organisation&apos;s admins can change its models.</Callout>}
      <ModelForm key={`${nodeId}/${model}`} node={stored.data} model={model} canEdit={canManage} cacheLine={cacheLine} />
      {budget}
    </>,
  )
}

/** How much of the organisation's input to the model its cache served in 30 days; null while unknown. */
function cacheUseWords(data: Optional<ModelUsageResponse> | undefined, failed: boolean): string | null {
  if (failed) return 'How much of it the cache served could not be loaded.'
  if (data === undefined || data === UNAVAILABLE) return null
  return modelCacheLine(data.models[0])
}

/** "an hour" or "five minutes". */
function ttlWords(ttl: '5m' | '1h'): string {
  return ttl === '1h' ? 'an hour' : 'five minutes'
}

function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link className="text-link" to={to}>
      Back to {label}
    </Link>
  )
}

/** A field of the model's settings: where a save started, so its tick and its error show there. */
type ModelField = keyof ModelSettingsDraft

/** The typed numbers, held apart from what is saved until each is left. */
type Typed = Pick<ModelSettingsDraft, 'maxOutputTokens' | 'maxConcurrent'>

const RESET_WORDS = "Use the connection's value"

/**
 * The model's four settings, initialised from props so a refetch never
 * discards what is being typed. Every save sends this model's whole entry
 * merged into the others, built on the connection as every change sent so
 * far leaves it.
 */
function ModelForm({ node, model, canEdit, cacheLine }: { node: PinnedNode; model: string; canEdit: boolean; cacheLine: string | null }) {
  const [own, setOwn] = useState<ModelSettingsDraft>(() => ownSettingsOf(node, model))
  const [typed, setTyped] = useState<Typed>(() => ({ maxOutputTokens: own.maxOutputTokens, maxConcurrent: own.maxConcurrent }))
  const [where, setWhere] = useState<ModelField | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()

  const save = useNodeSave(node.node_id)

  function change(at: ModelField, patch: Partial<ModelSettingsDraft>) {
    const next = { ...own, ...patch }
    setWhere(at)
    const found = modelRowProblem(model, next, node.max_concurrent)
    setProblem(found)
    if (found) return
    setOwn(next)
    save.mutate(modelUpdate(save.latest(node), model, next), { onSuccess: () => flash() })
  }

  /** A number is done with: saved when it changed and would be accepted. */
  function commit(at: keyof Typed, text: string) {
    const value = text.trim()
    if (value === own[at]) {
      if (where === at) setProblem(null)
      return
    }
    change(at, { [at]: value })
  }

  function reset(at: ModelField) {
    if (at === 'maxOutputTokens' || at === 'maxConcurrent') {
      setTyped((t) => ({ ...t, [at]: '' }))
      change(at, { [at]: '' })
    } else change(at, { [at]: null })
  }

  const rowError = (at: ModelField) => {
    if (where !== at) return undefined
    if (problem) return problem
    return save.isError ? refusalOf(save.error, 'Not saved.') : undefined
  }
  const resetButton = (at: ModelField, label: string, set: boolean) =>
    canEdit && set ? (
      <Button variant="ghost" size="sm" aria-label={`${RESET_WORDS} for ${label}`} onClick={() => reset(at)} disabled={save.isPending}>
        {RESET_WORDS}
      </Button>
    ) : null
  const hint = (words: string, resetNode: ReactNode) => (
    <>
      {words}
      {resetNode && <span style={{ display: 'block', marginTop: 'var(--space-2)' }}>{resetNode}</span>}
    </>
  )
  const numberControl = (at: keyof Typed, label: string, placeholder: string, max: number, readOnlyWords: string) =>
    canEdit ? (
      <TextInput
        type="number"
        min={1}
        max={max}
        aria-label={label}
        placeholder={placeholder}
        value={typed[at]}
        style={{ width: 140 }}
        onChange={(e) => {
          const value = e.target.value
          setTyped((t) => ({ ...t, [at]: value }))
        }}
        onBlur={(e) => commit(at, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit(at, e.currentTarget.value)
        }}
      />
    ) : (
      <span className="small muted">{readOnlyWords}</span>
    )

  const images = acceptsImages(node, own)
  const connectionTtl = node.prompt_cache_ttl ?? '5m'
  const cacheTtl = own.promptCacheTtl ?? connectionTtl
  const resetTtl = resetButton('promptCacheTtl', 'Keep the prompt cache for an hour', own.promptCacheTtl !== null)
  const defaultImages = node.multimodal ? 'Yes' : 'No'
  const maxOutput = maxOutputOf(node, own, model)
  const context = contextLengthWords(node, model)
  return (
    <DetailSection title="Settings" description={canEdit ? 'Each saves as you change it.' : undefined}>
      {needsMaxOutput(node, maxOutput) && <Callout tone="attention">{MAX_OUTPUT_REQUIRED}</Callout>}
      <SettingRow
        label="Enabled"
        saved={saved && where === 'enabled'}
        error={rowError('enabled')}
        hint={hint(
          own.enabled === false
            ? 'Switched off: neither routed to nor listed. Its settings are kept.'
            : 'On: requests for this model may come here.',
          null,
        )}
        control={
          canEdit ? (
            <Switch
              label="Enabled"
              checked={own.enabled !== false}
              disabled={save.isPending}
              // Switched on, an entry that sets nothing else leaves the list.
              onChange={(next) => change('enabled', { enabled: next ? null : false })}
            />
          ) : (
            <span className="small muted">{own.enabled === false ? 'Off' : 'On'}</span>
          )
        }
      />
      <SettingRow
        label="Accepts images"
        saved={saved && where === 'multimodal'}
        error={rowError('multimodal')}
        hint={hint(
          own.multimodal === null
            ? `Uses the connection's: ${defaultImages}.`
            : `Set for this model; the connection's is ${defaultImages}.`,
          resetButton('multimodal', 'Accepts images', own.multimodal !== null),
        )}
        control={
          canEdit ? (
            <Switch
              label="Accepts images"
              checked={images}
              disabled={save.isPending}
              onChange={(next) => change('multimodal', { multimodal: next })}
            />
          ) : (
            <span className="small muted">{images ? 'Yes' : 'No'}</span>
          )
        }
      />
      <SettingRow
        label="Max output tokens"
        saved={saved && where === 'maxOutputTokens'}
        error={rowError('maxOutputTokens')}
        hint={hint(
          own.maxOutputTokens
            ? `${maxOutputWords(maxOutput)}. Empty: ${maxOutputWords(inheritedMaxOutputOf(node, model))}.`
            : `${maxOutputWords(maxOutput)}.`,
          resetButton('maxOutputTokens', 'Max output tokens', own.maxOutputTokens !== ''),
        )}
        control={numberControl(
          'maxOutputTokens',
          'Max output tokens',
          maxOutputPlaceholder(node, model),
          MAX_OUTPUT_TOKENS_BOUND,
          maxOutputWords(maxOutput),
        )}
      />
      {context && (
        <SettingRow
          label="Context length"
          hint="The prompt and reply together, as the server's model listing reported it."
          control={<span className="small muted">{context}</span>}
        />
      )}
      <SettingRow
        label="Requests at a time"
        saved={saved && where === 'maxConcurrent'}
        error={rowError('maxConcurrent')}
        hint={hint(
          own.maxConcurrent
            ? `Set for this model, at most ${inheritedConcurrencyWords(node)}; empty uses it.`
            : `Uses ${inheritedConcurrencyWords(node)}.`,
          resetButton('maxConcurrent', 'Requests at a time', own.maxConcurrent !== ''),
        )}
        control={numberControl(
          'maxConcurrent',
          'Requests at a time',
          String(node.max_concurrent),
          Math.min(MAX_CONCURRENT_BOUND, node.max_concurrent),
          concurrencyWords(node, own),
        )}
      />
      {servesClaude(node) && (
        <SettingRow
          label="Keep the prompt cache for an hour"
          saved={saved && where === 'promptCacheTtl'}
          error={rowError('promptCacheTtl')}
          hint={
            <>
              {own.promptCacheTtl === null
                ? `Uses the connection's: ${ttlWords(connectionTtl)}.`
                : `Set for this model; the connection's is ${ttlWords(connectionTtl)}.`}{' '}
              An hour costs twice as much to write as five minutes, and pays when replies come more than five minutes apart;
              igni asks for an hour only when every connection serving this model keeps it for an hour.
              {cacheLine && <span style={{ display: 'block', marginTop: 'var(--space-2)' }}>{cacheLine}</span>}
              {resetTtl && <span style={{ display: 'block', marginTop: 'var(--space-2)' }}>{resetTtl}</span>}
            </>
          }
          control={
            canEdit ? (
              <Switch
                label="Keep the prompt cache for an hour"
                checked={cacheTtl === '1h'}
                disabled={save.isPending}
                onChange={(next) => change('promptCacheTtl', { promptCacheTtl: next ? '1h' : '5m' })}
              />
            ) : (
              <span className="small muted">{cacheTtl === '1h' ? 'An hour' : 'Five minutes'}</span>
            )
          }
        />
      )}
    </DetailSection>
  )
}

export default ModelSettingsPage
