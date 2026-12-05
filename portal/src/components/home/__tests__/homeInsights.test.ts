/** Home's mapping of the insight reads: tokens per model, counts against the band, cloud time. */
import { http, HttpResponse } from 'msw'
import { describe, expect, test } from 'vitest'

import { server } from '../../../test/server'
import type { LicenceModuleStatus, LicenceSeatReport, ModelUsage, OrgAwakeTime } from '../../../types'
import { cacheShare, cacheShareOf, cacheWords, cloudTime, hours, modelCacheLine, modelRows, percentWords, reportedAgo, requestWords, seatLine } from '../homeInsights'
import { getOptional, UNAVAILABLE } from '../homeQueries'

const NOW = Date.parse('2026-12-01T12:00:00Z')

const model = (name: string, tokens: number, requests: number): ModelUsage => ({
  model: name,
  input_tokens: tokens / 2,
  output_tokens: tokens / 2,
  total_tokens: tokens,
  request_count: requests,
})

const status = (over: Partial<LicenceModuleStatus> = {}): LicenceModuleStatus => ({
  module: 'fleet',
  state: 'valid',
  reason: null,
  licence_id: 'L1',
  customer: 'Acme',
  kind: 'commercial',
  users: 50,
  expires: null,
  read_only_from: null,
  days_left: 40,
  message: null,
  ...over,
})

const report = (over: Partial<LicenceSeatReport> = {}): LicenceSeatReport => ({
  module: 'fleet',
  people: 12,
  band: 50,
  over_band: false,
  grace_ends: null,
  term_start: '2026-01-01',
  client_id: 'gw',
  reported_at: '2026-12-01T11:55:00Z',
  ...over,
})

const awake = (over: Partial<OrgAwakeTime> = {}): OrgAwakeTime => ({
  org_id: 'org-1',
  month: '2026-12',
  used_vm_seconds: 7200,
  allowance_vm_seconds: 36_000,
  enforced: false,
  reported_at: null,
  ...over,
})

describe('modelRows', () => {
  test('busiest first by tokens, requests break a tie, at most the limit, bars against the top', () => {
    const rows = modelRows([model('a', 100, 1), model('b', 400, 2), model('c', 100, 9), model('d', 50, 1)], 3)
    expect(rows.map((r) => r.model)).toEqual(['b', 'c', 'a'])
    expect(rows.map((r) => r.share)).toEqual([1, 0.25, 0.25])
    expect(rows[0]).toMatchObject({ tokens: 400, requests: 2 })
  })

  test('a model with neither tokens nor requests is left out; nothing used is no rows', () => {
    expect(modelRows([model('idle', 0, 0), model('used', 0, 3)]).map((r) => r.model)).toEqual(['used'])
    expect(modelRows([model('used', 0, 3)])[0].share).toBe(0)
    expect(modelRows([])).toEqual([])
  })
})

describe('how much of a model\'s input the prompt cache served', () => {
  const cached = (read: number | null, of: number | null): ModelUsage => ({
    ...model('claude', 1000, 2),
    cache_read_tokens: read,
    cache_reported_input_tokens: of,
  })

  test('the share is of the input whose provider reported its cache', () => {
    expect(cacheShareOf(cached(880, 1000))).toBe(0.88)
    expect(cacheShareOf(cached(0, 1000))).toBe(0)
  })

  test('no report, nothing reported against, or an older server is no share', () => {
    expect(cacheShareOf(cached(null, null))).toBeNull()
    expect(cacheShareOf(cached(0, 0))).toBeNull()
    expect(cacheShareOf(model('old-server', 10, 1))).toBeNull()
  })

  test('a count past its input is held to all of it', () => {
    expect(cacheShareOf(cached(1200, 1000))).toBe(1)
  })

  test('any read and what it is a share of, as the totals and the team list send them', () => {
    expect(cacheShare(1_650_000, 1_810_000)).toBeCloseTo(0.9116)
    expect(cacheShare(0, 500)).toBe(0)
    expect(cacheShare(null, 500)).toBeNull()
    expect(cacheShare(500, null)).toBeNull()
    expect(cacheShare(undefined, undefined)).toBeNull()
    expect(cacheShare(0, 0)).toBeNull()
  })

  test('requests in words', () => {
    expect(requestWords(1)).toBe('1 request')
    expect(requestWords(0)).toBe('0 requests')
    expect(requestWords(1204)).toBe('1,204 requests')
  })

  test('in words, never rounding a little to nothing or nearly all to all', () => {
    expect(percentWords(0.88)).toBe('88%')
    expect(percentWords(0)).toBe('0%')
    expect(percentWords(1)).toBe('100%')
    expect(percentWords(0.004)).toBe('under 1%')
    expect(percentWords(0.996)).toBe('over 99%')
    expect(cacheWords(0.5)).toBe('50% from cache')
  })

  test('each model row carries its share', () => {
    const rows = modelRows([cached(900, 1000), model('local', 500, 1)])
    expect(rows.map((r) => [r.model, r.cached])).toEqual([
      ['claude', 0.9],
      ['local', null],
    ])
  })

  test("a model's page says it of the organisation's input, or that nothing reported it", () => {
    expect(modelCacheLine(cached(880, 1000))).toBe(
      "88% of your organisation's input to it in the last 30 days was read from the cache, on every connection that serves it.",
    )
    expect(modelCacheLine(undefined)).toBe('No request for it reported its cache in the last 30 days.')
    expect(modelCacheLine(cached(null, null))).toBe('No request for it reported its cache in the last 30 days.')
  })
})

describe('reportedAgo', () => {
  test('in words, by how long ago', () => {
    expect(reportedAgo('2026-12-01T11:59:30Z', NOW)).toBe('reported just now')
    expect(reportedAgo('2026-12-01T11:59:00Z', NOW)).toBe('reported 1 minute ago')
    expect(reportedAgo('2026-12-01T11:00:01Z', NOW)).toBe('reported 59 minutes ago')
    expect(reportedAgo('2026-12-01T11:00:00Z', NOW)).toBe('reported 1 hour ago')
    expect(reportedAgo('2026-11-30T12:00:01Z', NOW)).toBe('reported 23 hours ago')
    expect(reportedAgo('2026-11-28T12:00:00Z', NOW)).toMatch(/^reported on /)
    expect(reportedAgo('not a time', NOW)).toBe('reported at an unknown time')
  })
})

describe('seatLine', () => {
  test('the count against the licence band, and when it was reported', () => {
    expect(seatLine(status(), [report()], NOW)).toEqual({ text: '12 of 50 people', over: false, reported: 'reported 5 minutes ago' })
  })

  test("the licence's band wins over the report's; the report's is used when the licence names none", () => {
    expect(seatLine(status({ users: 100 }), [report({ band: 50 })], NOW)?.text).toBe('12 of 100 people')
    expect(seatLine(status({ users: null }), [report({ band: 50 })], NOW)?.text).toBe('12 of 50 people')
    expect(seatLine(status({ users: null }), [report({ band: null, people: 1 })], NOW)?.text).toBe('1 person counted')
  })

  test('over the band: as the module says, or by the count itself', () => {
    expect(seatLine(status(), [report({ over_band: true })], NOW)?.over).toBe(true)
    expect(seatLine(status(), [report({ people: 51 })], NOW)?.over).toBe(true)
    expect(seatLine(status(), [report({ people: 50 })], NOW)?.over).toBe(false)
  })

  test('a module that has not reported says so beside its band, never a number', () => {
    expect(seatLine(status(), [report({ module: 'codeindex' })], NOW)).toEqual({ text: 'Up to 50 people · count not reported', over: false, reported: null })
    expect(seatLine(status({ users: null }), [], NOW)?.text).toBe('Count not reported')
  })

  test('nothing to count: no licence, or a module that keeps no count', () => {
    expect(seatLine(status({ state: 'unlicensed' }), [report()], NOW)).toBeNull()
    expect(seatLine(status({ module: 'factory' }), [], NOW)).toBeNull()
    expect(seatLine(status({ module: 'autopilot' }), [], NOW)).toBeNull()
    expect(seatLine(status({ module: 'artifacts' }), [report({ module: 'artifacts', people: 3 })], NOW)?.text).toBe('3 of 50 people')
  })
})

describe('cloudTime', () => {
  test('hours: one decimal under ten, whole above', () => {
    expect(hours(0)).toBe('0 h')
    expect(hours(5400)).toBe('1.5 h')
    expect(hours(35_999)).toBe('10 h')
    expect(hours(45_000)).toBe('13 h')
  })

  test('used against the allowance, with its month', () => {
    expect(cloudTime(awake())).toEqual({ month: 'December 2026', used: '2 h', allowance: '10 h', ratio: 0.2, readout: '2 h of 10 h' })
  })

  test('no allowance is unlimited: no meter', () => {
    expect(cloudTime(awake({ allowance_vm_seconds: null }))).toMatchObject({ allowance: null, ratio: null, readout: '2 h · no allowance set' })
  })

  test('an allowance of zero is full', () => {
    expect(cloudTime(awake({ allowance_vm_seconds: 0, used_vm_seconds: 0 })).ratio).toBe(1)
  })

  test('a month it cannot read is shown as sent', () => {
    expect(cloudTime(awake({ month: 'soon' })).month).toBe('soon')
  })
})

describe('getOptional', () => {
  const has = (d: unknown) => typeof d === 'object' && d !== null && 'models' in d

  test('the answer, when it has what the section needs', async () => {
    server.use(http.get('/v1/x', () => HttpResponse.json({ models: [] })))
    expect(await getOptional('/x', has)).toEqual({ models: [] })
  })

  test('a 404, or an answer without the field, is unavailable', async () => {
    server.use(http.get('/v1/x', () => HttpResponse.json({ detail: 'Not Found' }, { status: 404 })))
    expect(await getOptional('/x', has)).toBe(UNAVAILABLE)
    server.use(http.get('/v1/x', () => HttpResponse.json({ data: [] })))
    expect(await getOptional('/x', has)).toBe(UNAVAILABLE)
  })

  test('any other failure is still an error', async () => {
    server.use(http.get('/v1/x', () => HttpResponse.json({ detail: 'no' }, { status: 403 })))
    await expect(getOptional('/x', has)).rejects.toMatchObject({ response: { status: 403 } })
    server.use(http.get('/v1/x', () => HttpResponse.json({ detail: 'boom' }, { status: 500 })))
    await expect(getOptional('/x', has)).rejects.toMatchObject({ response: { status: 500 } })
  })
})
