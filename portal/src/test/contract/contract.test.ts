/**
 * The portal's copy of the shared capacity contract (capacity plan §C0) is
 * the SDK's file byte for byte: each copy's sha256 is in `contract.lock`,
 * beside the SDK commit it came from, so this needs no network. Updating a
 * copy means updating the lock. The portal is a receiver, so it also keeps a
 * waiter with a field and a reason it does not know.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

import { whyWaiting } from '../../components/capacity/capacityText'
import { CONTRACT_DIR, contractSnapshot, orgWaiters } from './capacity'

function lock(): { commit: string | null; files: Map<string, string> } {
  const files = new Map<string, string>()
  let commit: string | null = null
  for (const line of readFileSync(join(CONTRACT_DIR, 'contract.lock'), 'utf8').split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue
    if (line.startsWith('sdk_commit=')) commit = line.slice('sdk_commit='.length)
    else {
      const [sha, file] = line.trim().split(/\s+/)
      files.set(file, sha)
    }
  }
  return { commit, files }
}

describe('the capacity contract copies', () => {
  test('the lock names the SDK commit and every copied file', () => {
    const { commit, files } = lock()
    expect(commit).toMatch(/^[0-9a-f]{40}$/)
    const copies = readdirSync(CONTRACT_DIR).filter((f) => f.endsWith('.json'))
    expect(copies).toEqual(['cloud-live-capacity.example.json'])
    expect([...files.keys()].sort()).toEqual(copies)
  })

  test('each copy is the locked file, byte for byte', () => {
    for (const [file, sha] of lock().files) {
      const actual = createHash('sha256').update(readFileSync(join(CONTRACT_DIR, file))).digest('hex')
      expect(actual, `${file} differs from the SDK's copy: update it and contract.lock together`).toBe(sha)
    }
  })

  test("the mock of an organisation's waiting list is built from the example", () => {
    expect(contractSnapshot().capabilities).toContain('capacity_limits')
    const a = orgWaiters('org_a', false)
    expect(a.map((w) => w.reason)).toEqual(['org_limit', 'app_limit'])
    expect(orgWaiters('org_b', true)[0].detail?.message).toMatch(/^insufficient host memory/)
    expect(orgWaiters('org_b', false)[0].detail).toBeNull()
  })

  test('a waiter with an extra field and an unknown reason is still shown', () => {
    const [w] = orgWaiters('org_a', false)
    const newer = { ...w, reason: 'gpu_limit', queue_v2: { lane: 3 }, detail_text: null }
    expect(whyWaiting(newer)).toBe('Waiting for room')
    expect(whyWaiting({ ...newer, detail_text: 'Every GPU is in use.' })).toBe('Every GPU is in use.')
  })
})
