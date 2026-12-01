/** A built-in synthetic org for servers that do not report live workspaces yet. */

import type { CloudLive, LiveProducer, LiveState } from './types'

const PEOPLE = [
  'Maria Lopez', 'Alex Chen', 'Priya Natarajan', 'Tom Becker', 'Sofia Rossi', 'Kenji Tanaka', 'Lena Novak', 'Omar Haddad',
  'Grace Kim', 'Lucas Martin', 'Amara Okafor', 'Jonas Berg', 'Chloe Dubois', 'Mateo Garcia', 'Hannah Weber', 'Ravi Kumar',
  'Isla Murphy', 'Daniel Cohen', 'Yuki Sato', 'Elena Petrova', 'Noah Williams', 'Fatima Zahra', 'Leo Fischer', 'Mia Johansson',
  'Samuel Adeyemi', 'Zoe Clarke', 'Ivan Horvat', 'Aisha Rahman', 'Felix Wagner', 'Nina Kowalski', 'Ethan Brooks', 'Lara Silva',
  'Hugo Laurent', 'Maya Patel', 'Oscar Lindqvist', 'Julia Costa', 'Arjun Mehta', 'Sara Ahmed', 'Victor Moreau', 'Emma Larsen',
]
const APPS = ['Billing digest', 'Code review bot', 'Docs indexer', 'Incident triage', 'Nightly reports', 'Release notes', 'Support inbox', 'Test runner']

const AWAKE: Record<string, { state: LiveState; minutes: number; cpu: number; mem: number }> = {
  'Maria Lopez': { state: 'working', minutes: 12, cpu: 64, mem: 2900 },
  'Kenji Tanaka': { state: 'working', minutes: 47, cpu: 38, mem: 3400 },
  'Grace Kim': { state: 'idle', minutes: 23, cpu: 3, mem: 1800 },
  'Ravi Kumar': { state: 'waking', minutes: 0, cpu: 12, mem: 600 },
  'Docs indexer': { state: 'working', minutes: 95, cpu: 81, mem: 5200 },
  'Support inbox': { state: 'suspending', minutes: 31, cpu: 1, mem: 1200 },
}

/** The sample at `now`; the same producers in the same order every time. */
export function sampleCloudLive(now: number = Date.now()): CloudLive {
  const make = (name: string, kind: 'person' | 'app', i: number): LiveProducer => {
    const a = AWAKE[name]
    const ceiling = kind === 'app' ? 8192 : 4096
    return {
      producer_id: `${kind}-${i}`,
      kind,
      name,
      user_id: kind === 'person' ? `user-${i}` : null,
      state: a?.state ?? 'asleep',
      awake_since: a ? new Date(now - a.minutes * 60_000).toISOString() : null,
      profile: kind === 'app' ? 'Large' : i % 3 === 0 ? 'Data science' : 'Standard',
      node_id: a ? (i % 2 === 0 ? 'node-a' : 'node-b') : null,
      cpu_pct: a ? a.cpu : null,
      memory_used_mib: a ? a.mem : null,
      memory_ceiling_mib: ceiling,
    }
  }
  const producers = [...PEOPLE.map((n, i) => make(n, 'person', i)), ...APPS.map((n, i) => make(n, 'app', i))]
  const awake = producers.filter((p) => p.state !== 'asleep')
  const byNode = (id: string) => awake.filter((p) => p.node_id === id)
  return {
    reported_at: new Date(now).toISOString(),
    stale: false,
    interval_s: 5,
    summary: {
      awake: awake.length,
      producers_total: producers.length,
      memory_used_mib: awake.reduce((s, p) => s + (p.memory_used_mib ?? 0), 0),
      memory_capacity_mib: 32768,
      awake_seconds_today: 14 * 3600 + 22 * 60,
    },
    producers,
    nodes: ['node-a', 'node-b'].map((id) => ({
      node_id: id,
      vms: byNode(id).length,
      memory_used_mib: byNode(id).reduce((s, p) => s + (p.memory_used_mib ?? 0), 0),
      memory_capacity_mib: 16384,
    })),
  }
}
