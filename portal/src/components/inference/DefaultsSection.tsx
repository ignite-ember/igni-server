import { useState } from 'react'

import { refusalOf } from '../../api/refusal'
import type { PinnedNode, PinnedNodeUpdate } from '../../types'
import { DetailSection } from '../../ui/DetailSection'
import { TextInput } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import { servesClaude } from './modelSettings'
import { MAX_CONCURRENT_BOUND, MAX_OUTPUT_TOKENS_BOUND, wholeUpTo } from './nodeDraft'
import { useNodeSave } from './useNodeSave'

type Field = 'max_concurrent' | 'max_output_tokens' | 'multimodal' | 'prompt_cache_ttl'

/**
 * The defaults the connection's models take: requests at a time, longest
 * reply, images, and on Claude how long its prompt cache lives. A switch saves at once, a number when it is left or on
 * Enter; each sends only itself, so nothing else on the page is overwritten.
 */
export function DefaultsSection({ node, canEdit }: { node: PinnedNode; canEdit: boolean }) {
  const save = useNodeSave(node.node_id)
  const [concurrency, setConcurrency] = useState(String(node.max_concurrent))
  const [output, setOutput] = useState(node.max_output_tokens == null ? '' : String(node.max_output_tokens))
  const stored = node.max_output_tokens ?? null
  const [where, setWhere] = useState<Field | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()

  function send(at: Field, update: PinnedNodeUpdate) {
    setWhere(at)
    setProblem(null)
    save.mutate(update, { onSuccess: () => flash() })
  }
  function commitConcurrency() {
    const value = wholeUpTo(concurrency, MAX_CONCURRENT_BOUND)
    if (value === null || value === undefined) {
      setWhere('max_concurrent')
      setProblem(`Requests at a time is a whole number from 1 to ${MAX_CONCURRENT_BOUND.toLocaleString('en')}.`)
      return
    }
    const above = (node.model_settings ?? []).find((s) => s.max_concurrent !== null && s.max_concurrent > value)
    if (above) {
      setWhere('max_concurrent')
      setProblem(`${above.model} has ${above.max_concurrent} requests at a time of its own: lower it on its page first.`)
      return
    }
    if (value !== node.max_concurrent) send('max_concurrent', { max_concurrent: value })
    else if (where === 'max_concurrent') setProblem(null)
  }
  function commitOutput() {
    const value = wholeUpTo(output, MAX_OUTPUT_TOKENS_BOUND)
    if (value === undefined) {
      setWhere('max_output_tokens')
      setProblem('Max output tokens is a whole number from 1 to 1,000,000, or blank to use what the server reports.')
      return
    }
    if (value !== stored) send('max_output_tokens', { max_output_tokens: value })
    else if (where === 'max_output_tokens') setProblem(null)
  }
  const errorAt = (at: Field) => {
    if (where !== at) return undefined
    return problem ?? (save.isError ? refusalOf(save.error, 'Not saved.') : undefined)
  }
  const onEnter = (commit: () => void) => (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') commit()
  }

  return (
    <DetailSection
      title="Defaults for its models"
      description="What each of its models takes unless the model sets its own."
    >
      <SettingRow
        label="Requests at a time"
        hint="How many requests igni has running here at once — for your own server, roughly vLLM's --max-num-seqs — and the most any one model may be given. It cannot see other users of the same server."
        saved={saved && where === 'max_concurrent'}
        error={errorAt('max_concurrent')}
        control={
          canEdit ? (
            <TextInput
              type="number"
              min={1}
              aria-label="Requests at a time"
              value={concurrency}
              style={{ width: 120 }}
              onChange={(e) => setConcurrency(e.target.value)}
              onBlur={commitConcurrency}
              onKeyDown={onEnter(commitConcurrency)}
            />
          ) : (
            <span className="small muted">{node.max_concurrent.toLocaleString('en')}</span>
          )
        }
      />
      <SettingRow
        label="Max output tokens"
        hint="The longest reply, in tokens, a request may ask for; a request asking for more is held to this. Blank leaves each model to what its server reports, else the provider’s default, which can be lower than the model allows."
        saved={saved && where === 'max_output_tokens'}
        error={errorAt('max_output_tokens')}
        control={
          canEdit ? (
            <TextInput
              type="number"
              min={1}
              aria-label="Max output tokens"
              placeholder="not set"
              value={output}
              style={{ width: 120 }}
              onChange={(e) => setOutput(e.target.value)}
              onBlur={commitOutput}
              onKeyDown={onEnter(commitOutput)}
            />
          ) : (
            <span className="small muted">
              {node.max_output_tokens == null ? 'Not set' : node.max_output_tokens.toLocaleString('en')}
            </span>
          )
        }
      />
      <SettingRow
        label="Accepts images"
        hint="Send its models requests that include pictures."
        saved={saved && where === 'multimodal'}
        error={errorAt('multimodal')}
        control={
          canEdit ? (
            <Switch
              label="Accepts images"
              checked={node.multimodal}
              disabled={save.isPending}
              onChange={(multimodal) => send('multimodal', { multimodal })}
            />
          ) : (
            <span className="small muted">{node.multimodal ? 'Yes' : 'No'}</span>
          )
        }
      />
      {servesClaude(node) && (
        <SettingRow
          label="Keep the prompt cache for an hour"
          hint="Claude keeps a prompt it has cached for five minutes. An hour costs twice as much to write, and pays when replies come more than five minutes apart."
          saved={saved && where === 'prompt_cache_ttl'}
          error={errorAt('prompt_cache_ttl')}
          control={
            canEdit ? (
              <Switch
                label="Keep the prompt cache for an hour"
                checked={node.prompt_cache_ttl === '1h'}
                disabled={save.isPending}
                onChange={(hour) => send('prompt_cache_ttl', { prompt_cache_ttl: hour ? '1h' : null })}
              />
            ) : (
              <span className="small muted">{node.prompt_cache_ttl === '1h' ? 'An hour' : 'Five minutes'}</span>
            )
          }
        />
      )}
    </DetailSection>
  )
}
