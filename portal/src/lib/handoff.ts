/**
 * What a page that just made something hands to the page it lands on, to be
 * shown there once: a temporary password, an invite link to pass on, a new
 * API key. Kept in memory rather than in the router's history state, which
 * the browser writes to disk and restores on reload, so a secret is never
 * stored and never comes back. Taken on the landing page's first render;
 * leaving and coming back finds nothing.
 */

import { useEffect, useState } from 'react'

const parcels = new Map<string, unknown>()

/** Leave `value` for the next page to mount `useHandedOff(key)`. */
export function handOff<T>(key: string, value: T): void {
  parcels.set(key, value)
}

/** What was handed off under `key`, once: the same value for the life of this component, gone for the next. */
export function useHandedOff<T>(key: string): T | undefined {
  const [value] = useState(() => parcels.get(key) as T | undefined)
  useEffect(() => {
    parcels.delete(key)
  }, [key])
  return value
}
