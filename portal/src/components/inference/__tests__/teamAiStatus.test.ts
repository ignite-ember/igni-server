import { describe, expect, test } from 'vitest'

import type { InferenceStatus, NodeStatus } from '../../../types'
import { teamAiStatus } from '../teamAiStatus'

function node(id: string, state: 'healthy' | 'unhealthy', detail: string | null = null, models = ['igni-1']): NodeStatus {
  return { id, models, health: { state, detail, latency_ms: null } } as unknown as NodeStatus
}

function status(nodes: NodeStatus[]): InferenceStatus {
  return { nodes, total_in_flight: 0, total_capacity: 0, utilization: 0, registration_enabled: false, heartbeat_interval_seconds: 30 }
}

describe("the team's AI status", () => {
  test('no connection is "Not set up", not an error', () => {
    expect(teamAiStatus(status([]))).toMatchObject({ status: 'off', word: 'Not set up' })
  })

  test('every connection answering is "Working", with the models it serves', () => {
    const s = teamAiStatus(status([node('a', 'healthy', null, ['b-model', 'a-model']), node('b', 'healthy', null, ['a-model'])]))
    expect(s).toEqual({ status: 'ok', word: 'Working', detail: null, models: ['a-model', 'b-model'] })
  })

  test('none answering is "Not responding", with the cause', () => {
    const s = teamAiStatus(status([node('a', 'unhealthy', 'No response within 3s')]))
    expect(s).toMatchObject({ status: 'broken', word: 'Not responding', detail: 'No response within 3s', models: [] })
  })

  test('some answering still works, and says how many do not', () => {
    const s = teamAiStatus(status([node('a', 'healthy'), node('b', 'unhealthy', 'Refused'), node('c', 'unhealthy')]))
    expect(s.status).toBe('attention')
    expect(s.word).toBe('Working')
    expect(s.detail).toBe('2 of 3 connections are not responding: Refused.')
  })

  test('one failing reads in the singular, without a cause when there is none', () => {
    expect(teamAiStatus(status([node('a', 'healthy'), node('b', 'unhealthy')])).detail).toBe('1 of 2 connections is not responding.')
  })
})
