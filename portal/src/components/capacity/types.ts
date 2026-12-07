/**
 * Running limits, priority and the wait for room (capacity plan §C1.4, §C3.10).
 *
 * Every GET carries `own` (what was stored here, null inherits), `effective`
 * (what applies), the level above, and whether the cloud applies it yet.
 */

/** Whether the cloud applies what was saved. */
export interface CapacityApplied {
  /** The last snapshot has the `capacity_limits` capability and a revision at least this setting's. */
  enforced: boolean
  /** The last snapshot has the `capacity_limits` capability: false is a Fleet before 0.1.17. Absent counts as true. */
  supported?: boolean
}

/** `GET/PUT /portal/capacity-caps`: the server's defaults, a super admin's. */
export interface PlatformCapacityCaps extends CapacityApplied {
  /** Apps and their spaces running at once in each organisation; null is no limit. */
  max_running: number | null
  count_people: boolean
  default_priority: number
  max_wait_s: number
  aging_step_s: number
  revision?: string
  updated_by?: string | null
  updated_at?: string | null
}

export type PlatformCapacityCapsBody = Pick<PlatformCapacityCaps, 'max_running' | 'count_people' | 'default_priority' | 'max_wait_s' | 'aging_step_s'>

/** What a super admin stores for one organisation, and the org admin's own limit; null inherits. */
export interface OrgCapacityOwn {
  /** The ceiling, a super admin's. */
  max_running: number | null
  /** The organisation's own limit, an org admin's, at most the ceiling. */
  own_max_running: number | null
  count_people: boolean | null
  priority: number | null
  app_priority_min: number | null
  app_priority_max: number | null
  max_wait_s: number | null
}

export interface OrgCapacityEffective {
  /** The super admin's ceiling, or the server's: null is no limit. */
  ceiling: number | null
  /** What the cloud enforces: the smaller of the own limit and the ceiling. */
  max_running: number | null
  count_people: boolean
  priority: number
  app_priority_min: number
  app_priority_max: number
  max_wait_s: number
}

/** `GET /portal/orgs/{org_id}/capacity`. */
export interface OrgCapacity extends CapacityApplied {
  org_id: string
  own: OrgCapacityOwn
  effective: OrgCapacityEffective
  /** The server's defaults, what an empty value here inherits. */
  server: PlatformCapacityCapsBody
  /** `server`: the own limit stored is above the ceiling and is served clamped to it. */
  capped_by: 'server' | null
  /** From the last snapshot; null while it is stale. */
  running: number | null
  waiting: number | null
}

export type OrgCapacityBody = Omit<OrgCapacityOwn, 'own_max_running'>

/** `GET/PUT /portal/apps/{app_id}/capacity`. */
export interface AppCapacity extends CapacityApplied {
  app_id: string
  own: { max_running: number | null; priority: number | null }
  effective: { max_running: number | null; priority: number }
  organisation: { max_running: number | null; priority: number; app_priority_min: number; app_priority_max: number }
  /** `organisation`: the app's stored limit is above the organisation's and is served clamped. */
  capped_by: 'organisation' | null
}

/** `GET/PUT /portal/orgs/{org_id}/vm-profiles/{profile_id}/capacity`. */
export interface ProfileCapacity extends CapacityApplied {
  profile_id: string
  own: { max_running: number | null }
  effective: { max_running: number | null }
  organisation: { max_running: number | null; count_people: boolean }
  capped_by: 'organisation' | null
}

/** What a node said when it refused a start; a super admin's only. */
export interface WaiterDetail {
  node: string | null
  message: string
  needs_mib?: number | null
  can_place_mib?: number | null
  bound?: string | null
}

/**
 * One start waiting for room, in `OrgCloudLive.waiting`. `reason` and
 * `class` are kept as strings: a newer Fleet may send ones this does not know.
 */
export interface OrgWaiter {
  org_id: string
  user_id?: string | null
  /** Its profile's name. */
  profile?: string | null
  kind: 'person' | 'app' | 'space' | string
  producer_id: string
  app_id: string | null
  profile_id: string | null
  /** A person's name or address, an app's or space's name; its id when there is none. */
  name: string
  class: string
  /** `org_limit`, `app_limit`, `profile_limit`, `memory`, or one this portal does not know. */
  reason: string
  blocked_by: string[]
  /** 1 is next, within the queue it waits in; below 1 is not shown. */
  position: number
  limit: number | null
  running: number | null
  /** Null from a gateway that does not say. */
  priority: number | null
  level: number | null
  since: string
  /** Only with enough history; null shows the position alone. */
  eta_s: number | null
  interactive: boolean
  /** Super admins only. */
  detail?: WaiterDetail | null
  /** The plain sentence an org admin gets in place of `detail`. */
  detail_text?: string | null
}
