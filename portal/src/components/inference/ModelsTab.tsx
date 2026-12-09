import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { NodeProbeResult, PinnedNode } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { PageEmpty } from '../../ui/PageEmpty'
import { useToast } from '../../ui/useToast'
import { countOf } from '../../utils/plural'
import { useBudgetOrg, useModelBudgets } from '../budgets/useModelBudgets'
import { AddSavedModel } from './connect/AddSavedModel'
import { KINDS } from './kinds'
import { ModelCards } from './ModelCards'
import { addedModelUpdate, foundModels, isEnabled, modelUpdate, nodeKey, ownSettingsOf } from './modelSettings'
import { useNodeSave } from './useNodeSave'
import { useViewedOrg } from './useViewedOrg'

type Show = 'enabled' | 'disabled'

/**
 * The Models tab: every model found on the connection, switched on or off on
 * its card, the card opening the model's page for the rest. Whoever manages
 * it may ask a provider that lists (an own server, Anthropic, Bedrock) again
 * for what it serves — one never asked is asked once on open — and add a
 * model its listing does not show by its ID, tested first.
 */
export function ModelsTab({ node, canManage }: { node: PinnedNode; canManage: boolean }) {
  const queryClient = useQueryClient()
  const org = useViewedOrg()
  const [show, setShow] = useState<Show>('enabled')
  const [where, setWhere] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const toast = useToast()
  const save = useNodeSave(node.node_id)
  const canRefresh = canManage && KINDS[node.kind].lists
  const budgetOrg = useBudgetOrg()
  const budgets = useModelBudgets(budgetOrg.orgId, { enabled: budgetOrg.mayManage })

  const refresh = useMutation({
    mutationFn: () => client.post<NodeProbeResult>(`/portal/inference/nodes/${encodeURIComponent(node.node_id)}/discover`, {}, { params: org.params }).then((r) => r.data),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: nodeKey(node.node_id, org.orgId) })
    },
  })
  const { mutate: runRefresh } = refresh
  const asked = useRef(false)
  useEffect(() => {
    if (canRefresh && node.discovered_models === null && !asked.current) {
      asked.current = true
      runRefresh()
    }
  }, [canRefresh, node.discovered_models, runRefresh])

  const found = foundModels(node)
  const enabled = found.filter((model) => isEnabled(node, model))
  const disabled = found.filter((model) => !isEnabled(node, model))
  const shown = show === 'enabled' ? enabled : disabled

  function toggle(model: string, on: boolean) {
    const latest = save.latest(node)
    setWhere(model)
    save.mutate(modelUpdate(latest, model, { ...ownSettingsOf(latest, model), enabled: on ? null : false }))
  }

  function addModel(name: string, providerId: string) {
    setWhere(name)
    save.mutate(addedModelUpdate(save.latest(node), name, providerId), {
      onSuccess: () => {
        setAdding(false)
        setShow('enabled')
        toast({ title: `${name} added`, body: 'It is switched on, with the connection’s defaults.' })
      },
    })
  }

  return (
    <section className="panel-group" aria-label="Models">
      <header className="panel-group-head">
        <div className="segmented" role="group" aria-label="Show">
          <button type="button" aria-pressed={show === 'enabled'} onClick={() => setShow('enabled')}>
            Enabled ({enabled.length})
          </button>
          <button type="button" aria-pressed={show === 'disabled'} onClick={() => setShow('disabled')}>
            Disabled ({disabled.length})
          </button>
        </div>
        {canManage && (
          <span className="panel-group-actions">
            {canRefresh && (
              <Button size="sm" variant="ghost" icon={<Icon name="refresh" />} busy={refresh.isPending} onClick={() => refresh.mutate()}>
                Refresh models
              </Button>
            )}
            <Button size="sm" icon={<Icon name="plus" />} onClick={() => setAdding(true)} disabled={adding}>
              Add model
            </Button>
          </span>
        )}
      </header>
      <p className="help-line">
        {found.length === 0
          ? 'No models are known on this connection yet.'
          : `${countOf(found.length, 'model')} found on this connection. Open a model to set its own limits and its usage budget; anything it does not set takes the connection’s defaults on the Connection tab.`}
      </p>
      {adding && (
        <AddSavedModel
          node={node}
          params={org.params}
          saving={save.isPending}
          onAdd={addModel}
          onCancel={() => setAdding(false)}
        />
      )}
      {refresh.isError && <Banner title="Could not ask the provider">{refusalOf(refresh.error, 'Try again.')}</Banner>}
      {refresh.data && <RefreshOutcome probe={refresh.data} />}
      {save.isError && where && (
        <p className="ui-error" role="alert">
          {refusalOf(save.error, `${where} was not changed.`)}
        </p>
      )}
      {shown.length > 0 ? (
        <ModelCards
          node={node}
          models={shown}
          link={org.link}
          onToggle={canManage ? toggle : undefined}
          budgets={budgets.data?.budgets}
        />
      ) : show === 'enabled' ? (
        <PageEmpty
          title="No models are switched on here"
          hint={
            canManage
              ? 'Switch some on under Disabled: until then nothing is sent to this connection.'
              : 'Nothing is sent to this connection until an admin switches some on.'
          }
        />
      ) : (
        <PageEmpty title="Every model found here is switched on" />
      )}
    </section>
  )
}

function RefreshOutcome({ probe }: { probe: NodeProbeResult }) {
  if (probe.needs_credentials) {
    return (
      <Banner title="The credentials were refused">
        It answered but refused the request, so the models found before are kept. Check how it signs in on the Connection tab.
      </Banner>
    )
  }
  if (!probe.reachable) {
    return <Banner title="Nothing answered">{probe.detail ?? 'No response.'} The models found before are kept.</Banner>
  }
  return (
    <p className="help-line" role="status">
      Found {countOf(probe.models.length, 'model')}.
    </p>
  )
}
