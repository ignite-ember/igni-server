import { describe, expect, test } from 'vitest'

import { orderSteps, setupIncomplete, setupSteps, stepProgress } from '../setupSteps'

describe('setup steps', () => {
  test('each step is done only by its own fact', () => {
    const done = (f: Parameters<typeof setupSteps>[0]) => setupSteps(f).map((s) => s.done)
    expect(done({ modelWorking: true, customGroups: 0, othersInTeam: 0 })).toEqual([true, false, false])
    expect(done({ modelWorking: false, customGroups: 2, othersInTeam: 0 })).toEqual([false, true, false])
    expect(done({ modelWorking: null, customGroups: null, othersInTeam: 1 })).toEqual([false, false, true])
  })

  test('incomplete until all three are done', () => {
    expect(setupIncomplete({ modelWorking: true, customGroups: 1, othersInTeam: 1 })).toBe(false)
    expect(setupIncomplete({ modelWorking: true, customGroups: 1, othersInTeam: 0 })).toBe(true)
    expect(setupIncomplete({ modelWorking: false, customGroups: 1, othersInTeam: 1 })).toBe(true)
  })

  test('nothing known yet shows nothing, rather than a checklist that then ticks itself', () => {
    expect(setupIncomplete({ modelWorking: null, customGroups: null, othersInTeam: null })).toBe(false)
  })

  test('the steps link where the work is done', () => {
    expect(setupSteps({ modelWorking: null, customGroups: null, othersInTeam: null }).map((s) => s.to)).toEqual(['/models', '/groups', '/team'])
  })
})

describe('ordering and counting', () => {
  const s = (id: string, done: boolean | null) => ({ id, done })

  test('to do first, then each person, then done, each keeping its order', () => {
    expect(orderSteps([s('a', true), s('b', false), s('c', null), s('d', false), s('e', true)]).map((x) => x.id)).toEqual(['b', 'd', 'c', 'a', 'e'])
  })

  test('only steps the server can tick are counted, and complete means every one of them', () => {
    expect(stepProgress([s('a', true), s('b', false), s('c', null)])).toEqual({ done: 1, tracked: 2, complete: false })
    expect(stepProgress([s('a', true), s('b', true), s('c', null)])).toEqual({ done: 2, tracked: 2, complete: true })
    expect(stepProgress([s('c', null)])).toEqual({ done: 0, tracked: 0, complete: false })
  })

  test('each step offers its own action', () => {
    expect(setupSteps({ modelWorking: null, customGroups: null, othersInTeam: null }).map((x) => x.action)).toEqual(['Connect a model', 'Make a group', 'Invite people'])
  })
})
