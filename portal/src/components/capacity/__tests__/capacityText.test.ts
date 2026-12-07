/** The words of the running limits: places in line, why a start waits, the facts of a wait, and the applying note. */
import { describe, expect, test } from 'vitest'

import { orgCapacity } from '../../../test/contract/capacity'
import { APPLYING, applyNote, isApplying, minutesOf, OLD_FLEET, ordinal, readSentences, waitFacts, whyWaiting } from '../capacityText'

describe('ordinal', () => {
  test.each([
    [1, '1st'],
    [2, '2nd'],
    [3, '3rd'],
    [4, '4th'],
    [11, '11th'],
    [12, '12th'],
    [13, '13th'],
    [21, '21st'],
    [22, '22nd'],
    [101, '101st'],
    [111, '111th'],
  ])('%i is %s', (n, word) => expect(ordinal(n)).toBe(word))
})

describe('why a start waits', () => {
  test('one sentence per reason, with the limit when there is one', () => {
    expect(whyWaiting({ reason: 'org_limit', limit: 10 })).toBe("Your organisation's limit of 10 is reached")
    expect(whyWaiting({ reason: 'app_limit', limit: 2 })).toBe("This app's limit of 2 is reached")
    expect(whyWaiting({ reason: 'profile_limit', limit: 3 })).toBe("This profile's limit of 3 is reached")
    expect(whyWaiting({ reason: 'memory', limit: null })).toBe('The servers are full right now')
    expect(whyWaiting({ reason: 'org_limit', limit: null })).toBe("Your organisation's limit is reached")
  })

  test("a reason this portal does not know says the server's sentence, or that it waits for room", () => {
    expect(whyWaiting({ reason: 'gpu_limit', limit: 1, detail_text: 'Every GPU is in use.' })).toBe('Every GPU is in use.')
    expect(whyWaiting({ reason: 'gpu_limit', limit: 1 })).toBe('Waiting for room')
  })
})

describe('the facts of a wait', () => {
  const now = Date.parse('2026-12-07T10:00:00Z')

  test('how long, its place, and about when only when the cloud knows', () => {
    expect(waitFacts({ since: '2026-12-07T09:57:00Z', position: 4, eta_s: null }, now)).toEqual(['waiting 3 min', '4th in line'])
    expect(waitFacts({ since: '2026-12-07T09:59:50Z', position: 1, eta_s: 120 }, now)).toEqual(['waiting under a minute', '1st in line', 'about 2 min'])
    expect(waitFacts({ since: '2026-12-07T09:59:50Z', position: 2, eta_s: 30 }, now)).toEqual(['waiting under a minute', '2nd in line', 'about a minute'])
  })

  test('a place below 1 is not said', () => {
    expect(waitFacts({ since: '2026-12-07T09:57:00Z', position: 0, eta_s: null }, now)).toEqual(['waiting 3 min'])
  })
})

describe('the applying note', () => {
  test('an old Fleet, saved and applying, or nothing once applied', () => {
    expect(applyNote({ enforced: false, supported: false })).toBe(OLD_FLEET)
    expect(applyNote({ enforced: false, supported: true })).toBe(APPLYING)
    expect(applyNote({ enforced: false })).toBe(APPLYING)
    expect(applyNote({ enforced: true, supported: true })).toBeNull()
    expect(applyNote(undefined)).toBeNull()
  })

  test('only applying is read again: an old Fleet never catches up', () => {
    expect(isApplying({ enforced: false, supported: true })).toBe(true)
    expect(isApplying({ enforced: false, supported: false })).toBe(false)
    expect(isApplying({ enforced: true })).toBe(false)
  })

  test('minutes keep a half', () => {
    expect(minutesOf(900)).toBe(15)
    expect(minutesOf(30)).toBe(0.5)
  })
})

describe("what an org admin reads", () => {
  test('one sentence per value', () => {
    expect(readSentences(orgCapacity())).toEqual([
      "Your organisation can run 10 apps at once. Set by your server's administrator.",
      "People's workspaces do not count toward the limits.",
      "Your organisation's priority is 5.",
      'Apps may choose a priority from 3 to 8.',
      'The longest wait for room is 15 minutes.',
    ])
  })

  test('no ceiling, people counted, and one priority for every app', () => {
    const c = orgCapacity()
    const sentences = readSentences({ ...c, effective: { ...c.effective, ceiling: null, count_people: true, app_priority_min: 5, app_priority_max: 5, max_wait_s: 60 } })
    expect(sentences).toEqual([
      "Your server's administrator sets no limit on how many apps your organisation runs at once.",
      "People's workspaces count toward the limits.",
      "Your organisation's priority is 5.",
      'Every app runs at priority 5.',
      'The longest wait for room is 1 minute.',
    ])
  })
})
