/** The keep-awake windows: a workspace held awake, and until when. */

import type { LiveKind } from '../live/types'

/** The producers a window can stand for: an app's own workspace, or a space's. */
export type KeepAwakeKind = 'app' | 'space'

/** One workspace held awake, and for how long. */
export interface KeepAwakeWindow {
  kind: KeepAwakeKind
  /** The producer's id: an app's id, or a space's. */
  id: string
  /** Its name, as the server names it. */
  name: string
  /** When the window ends (UTC). */
  keep_awake_until: string
  /** How long the window is, in seconds. */
  seconds: number
}

/** What `GET /portal/orgs/{org_id}/keep-awake` answers. */
export interface KeepAwakeList {
  workspaces: KeepAwakeWindow[]
  /** The longest window a workspace may be held awake for. */
  max_keep_awake_s: number
}

/** A producer to hold awake, and for how long. */
export interface HoldRequest {
  kind: KeepAwakeKind
  id: string
  name: string
  seconds: number
}

/** A producer to let go idle again. */
export interface ReleaseRequest {
  kind: KeepAwakeKind
  id: string
  name: string
}

/** The windows that stand, and what the operator may do about them. */
export interface KeepAwakeView {
  /** The windows the organisation holds, as the server lists them. */
  windows: KeepAwakeWindow[]
  /** The longest window a workspace may be held awake for; 0 when the server does not say. */
  maxSeconds: number
  /** The window a producer holds, if it holds one. */
  held: (kind: LiveKind, id: string) => KeepAwakeWindow | undefined
  /** Hold a producer awake for a while; rejects with the server's sentence. */
  hold: (request: HoldRequest) => Promise<void>
  /** Let a held producer go idle again; rejects with the server's sentence. */
  release: (request: ReleaseRequest) => Promise<void>
}
