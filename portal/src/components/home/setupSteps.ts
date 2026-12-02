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
  /** The one thing to do while it is not done, as its link says it. */
  action: string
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
      action: 'Connect a model',
      icon: 'sparkle',
      done: facts.modelWorking === true,
    },
    {
      id: 'groups',
      title: 'Decide what people get',
      hint: 'A group sets the agents, tools and connections its members can use.',
      to: '/groups',
      action: 'Make a group',
      icon: 'people',
      done: (facts.customGroups ?? 0) > 0,
    },
    {
      id: 'team',
      title: 'Invite your team',
      hint: 'Add people by email.',
      to: '/team',
      action: 'Invite people',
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

/** What a checklist row needs to be ordered and counted: done, to do, or each person's own (null). */
export interface Checkable {
  done: boolean | null
}

/** Steps still to do first, then each person's own, then the done ones; each group keeps its order. */
export function orderSteps<T extends Checkable>(items: T[]): T[] {
  return [...items.filter((i) => i.done === false), ...items.filter((i) => i.done === null), ...items.filter((i) => i.done === true)]
}

/** "2 of 3 done": only steps the server can tick are counted. */
export function stepProgress(items: Checkable[]): { done: number; tracked: number; complete: boolean } {
  const tracked = items.filter((i) => i.done !== null)
  const done = tracked.filter((i) => i.done).length
  return { done, tracked: tracked.length, complete: tracked.length > 0 && done === tracked.length }
}
