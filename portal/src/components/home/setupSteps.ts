/** The admin's first-run checklist, worked out from what the server already holds. */

import type { IconName } from '../../ui/Icon'

export interface SetupFacts {
  /** null while unknown (still loading, or the server would not say). */
  modelWorking: boolean | null
  /** Groups besides Default, or a Default given to people already. */
  customGroups: number | null
  /** Members, active or invited, besides the admin. */
  othersInTeam: number | null
}

export interface SetupStep {
  id: 'model' | 'groups' | 'team'
  title: string
  hint: string
  to: string
  icon: IconName
  done: boolean
}

export function setupSteps(facts: SetupFacts): SetupStep[] {
  return [
    {
      id: 'model',
      title: 'Connect a model',
      hint: 'Choose which model your team uses.',
      to: '/models',
      icon: 'sparkle',
      done: facts.modelWorking === true,
    },
    {
      id: 'groups',
      title: 'Decide what people get',
      hint: 'A group sets the agents, tools and connections its members can use.',
      to: '/groups',
      icon: 'stack',
      done: (facts.customGroups ?? 0) > 0,
    },
    {
      id: 'team',
      title: 'Invite your team',
      hint: 'Add people by email.',
      to: '/team',
      icon: 'person',
      done: (facts.othersInTeam ?? 0) > 0,
    },
  ]
}

/** Show the checklist until every step is done; never while the facts are still unknown. */
export function setupIncomplete(facts: SetupFacts): boolean {
  if (facts.modelWorking === null && facts.customGroups === null && facts.othersInTeam === null) return false
  return setupSteps(facts).some((s) => !s.done)
}
