import type { ModelBudget, PinnedNode } from '../../types'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { Switch } from '../../ui/Switch'
import { budgetChip } from '../budgets/budgetText'
import { modelPath } from './fleet'
import { acceptsImages, concurrencyWords, maxOutputChip, maxOutputOf, ownSettingsOf } from './modelSettings'

/**
 * One card per model, its values at a glance as chips, "(default)" where it
 * takes the connection's and its max output with where it came from, and how much of the organisation's usage budget on
 * it is used when it has one. The name opens the model's page; the switch, when the viewer may change the connection,
 * turns the model on or off.
 */
export function ModelCards({
  node,
  models,
  link = (path) => path,
  onToggle,
  busy = false,
  budgets = [],
}: {
  node: PinnedNode
  models: string[]
  /** Keeps the organisation being viewed on the model's link. */
  link?: (path: string) => string
  /** Absent shows no switch. */
  onToggle?: (model: string, on: boolean) => void
  busy?: boolean
  /** The organisation's budgets; a model with one carries its state. */
  budgets?: ModelBudget[]
}) {
  return (
    <CardGrid label="Models">
      {models.map((model) => {
        const own = ownSettingsOf(node, model)
        const on = own.enabled !== false
        const budget = budgetChip(budgets.filter((b) => b.model === model))
        return (
          <Card
            key={model}
            name={model}
            to={link(modelPath(node.node_id, model))}
            tile={<Icon name="sparkle" />}
            actions={
              onToggle && (
                <Switch label={`${model} enabled`} checked={on} disabled={busy} onChange={(next) => onToggle(model, next)} />
              )
            }
            chips={
              <>
                {on ? <Chip>Enabled</Chip> : <Chip tone="faint">Off</Chip>}
                {acceptsImages(node, own) ? <Chip>Accepts images</Chip> : <Chip tone="faint">No images</Chip>}
                <Chip>{maxOutputChip(maxOutputOf(node, own, model))}</Chip>
                <Chip>Requests at a time: {concurrencyWords(node, own)}</Chip>
                {budget && <Chip tone={budget.tone}>{budget.words}</Chip>}
              </>
            }
          />
        )
      })}
    </CardGrid>
  )
}
