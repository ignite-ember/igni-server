import type { NodeStatus } from '../../types'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { Chip } from '../../ui/Chip'
import { DetailSection } from '../../ui/DetailSection'
import { Icon } from '../../ui/Icon'
import { modelPath } from '../inference/fleet'
import { budgetChip } from './budgetText'
import { useBudgetOrg, useModelBudgets } from './useModelBudgets'

/**
 * The models of a connection set outside the portal, each opening its page
 * for the organisation's usage budget on it — the one thing about them that
 * is set here. Only for whoever may set budgets.
 */
export function ServedModelBudgets({ node, link }: { node: NodeStatus; link: (path: string) => string }) {
  const budgetOrg = useBudgetOrg()
  const budgets = useModelBudgets(budgetOrg.orgId, { enabled: budgetOrg.mayManage })
  if (!budgetOrg.mayManage || node.models.length === 0) return null
  return (
    <DetailSection title="Models" description="Open a model to set the organisation's usage budget on it.">
      <CardGrid label="Models">
        {node.models.map((model) => {
          const chip = budgetChip((budgets.data?.budgets ?? []).filter((b) => b.model === model))
          return (
            <Card
              key={model}
              name={model}
              to={link(modelPath(node.id, model))}
              tile={<Icon name="sparkle" />}
              chips={chip ? <Chip tone={chip.tone}>{chip.words}</Chip> : <Chip tone="faint">No budget</Chip>}
            />
          )
        })}
      </CardGrid>
    </DetailSection>
  )
}
