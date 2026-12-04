/**
 * One model a connection serves, under Models & limits › the connection:
 * its own switches and limits, each empty one taking the connection's.
 *
 * It saves as you edit, as the connection's page does — a switch at once, a
 * number when it is left or Enter is pressed — and sends only
 * `model_settings`: every other model's entry as stored, this model's
 * replaced (`modelSettingsWith`). Read-only for whoever may not change the
 * connection.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { SOURCE_DETAIL } from '../components/inference/display'
import { connectionName, connectionPath, connectionsBack, INFERENCE_STATUS_KEY } from '../components/inference/fleet'
import {
  acceptsImages,
  concurrencyWords,
  inheritedConcurrencyWords,
  inheritedMaxOutputWords,
  maxOutputPlaceholder,
  maxOutputWords,
  ownSettingsOf,
} from '../components/inference/modelSettings'
import { MAX_CONCURRENT_BOUND, MAX_OUTPUT_TOKENS_BOUND, modelRowProblem, type ModelSettingsDraft, modelSettingsWith } from '../components/inference/nodeDraft'
import { managesConnection, scopeOf, sharedReadOnlyNote } from '../components/inference/scope'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { InferenceStatus, PinnedNode, PinnedNodeUpdate } from '../types'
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

  const live = useQuery({
    queryKey: INFERENCE_STATUS_KEY,
    queryFn: () => client.get<InferenceStatus>('/portal/inference').then((r) => r.data),
  })
  const node = live.data?.nodes.find((n) => n.id === nodeId)
  const stored = useQuery<PinnedNode>({
    queryKey: ['inference-node', nodeId],
    queryFn: () => client.get<PinnedNode>(`/portal/inference/nodes/${encodeURIComponent(nodeId)}`).then((r) => r.data),
    retry: false,
  })
  const definedElsewhere = isAxiosError(stored.error) && stored.error.response?.status === 404

  const owner = stored.data ?? node
  const own = owner ? scopeOf(owner) === 'organization' : false
  const canManage = owner ? managesConnection(owner, me.data) : superAdmin
  const back = connectionsBack(own, superAdmin)
  const name = owner ? connectionName(owner) : live.isPending || stored.isPending ? 'Connection' : nodeId
  const toConnection = connectionPath(nodeId)
  useDocumentTitle(model)

  const shell = (children: ReactNode) => (
    <PageShell
      title={model}
      subtitle="What this connection does for this one model. Anything left empty takes the connection's value."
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
      node ? (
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
  if (!stored.data.models.includes(model)) {
    return shell(
      <PageEmpty
        title={`${name} serves no model called ${model}`}
        hint="It may have been taken off the connection's models."
        action={<BackLink to={toConnection} label={name} />}
      />,
    )
  }

  return shell(
    <>
      {!canManage && <Callout>{sharedReadOnlyNote(stored.data)}</Callout>}
      <ModelForm key={`${nodeId}/${model}`} node={stored.data} model={model} canEdit={canManage} />
    </>,
  )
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
 * merged into the stored others.
 */
function ModelForm({ node, model, canEdit }: { node: PinnedNode; model: string; canEdit: boolean }) {
  const queryClient = useQueryClient()
  const [own, setOwn] = useState<ModelSettingsDraft>(() => ownSettingsOf(node, model))
  const [typed, setTyped] = useState<Typed>(() => ({ maxOutputTokens: own.maxOutputTokens, maxConcurrent: own.maxConcurrent }))
  const [where, setWhere] = useState<ModelField | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()

  const save = useMutation({
    mutationFn: (row: ModelSettingsDraft) => {
      const update: PinnedNodeUpdate = { model_settings: modelSettingsWith(node, model, row) }
      return client.patch<PinnedNode>(`/portal/inference/nodes/${encodeURIComponent(node.node_id)}`, update).then((r) => r.data)
    },
    onSuccess: async (answer) => {
      queryClient.setQueryData(['inference-node', node.node_id], answer)
      flash()
      await queryClient.invalidateQueries({ queryKey: INFERENCE_STATUS_KEY })
    },
  })

  function change(at: ModelField, patch: Partial<ModelSettingsDraft>) {
    const next = { ...own, ...patch }
    setWhere(at)
    const found = modelRowProblem(model, next, node.max_concurrent)
    setProblem(found)
    if (found) return
    setOwn(next)
    save.mutate(next)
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
  const connectionImages = node.multimodal ? 'Yes' : 'No'
  return (
    <DetailSection title="Settings" description={canEdit ? 'Each saves as you change it.' : undefined}>
      <SettingRow
        label="Enabled"
        saved={saved && where === 'enabled'}
        error={rowError('enabled')}
        hint={hint(
          own.enabled === false
            ? 'Switched off for this model: neither routed to nor listed.'
            : 'On, as every model the connection serves is unless switched off here.',
          resetButton('enabled', 'Enabled', own.enabled !== null),
        )}
        control={
          canEdit ? (
            <Switch
              label="Enabled"
              checked={own.enabled !== false}
              disabled={save.isPending}
              // On is the connection's: switched back on, the model follows it again.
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
            ? `Uses the connection's: ${connectionImages}.`
            : `Set for this model; the connection's is ${connectionImages}.`,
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
            ? `Set for this model; empty uses ${inheritedMaxOutputWords(node)}.`
            : `Uses ${inheritedMaxOutputWords(node)}.`,
          resetButton('maxOutputTokens', 'Max output tokens', own.maxOutputTokens !== ''),
        )}
        control={numberControl(
          'maxOutputTokens',
          'Max output tokens',
          maxOutputPlaceholder(node),
          MAX_OUTPUT_TOKENS_BOUND,
          maxOutputWords(node, own),
        )}
      />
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
    </DetailSection>
  )
}

export default ModelSettingsPage
