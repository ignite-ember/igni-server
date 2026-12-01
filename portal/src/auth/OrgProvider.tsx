import { useState, useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useMe } from '../hooks/useMe'
import type { OrgSummary } from '../types'
import { OrgContext, type OrgContextValue } from './orgContext'
import { ACTIVE_ORG_KEY, ORG_HINT_SESSION_KEY } from './storageKeys'
import { useAuth } from './useAuth'

/**
 * Owns the signed-in account's organisations and which one is active.
 *
 * The list comes from `/me`, read here once the session is known; the
 * active one is kept in localStorage so it survives a reload.
 */
/** A short, non-reversible tag for a session token: enough to tell sessions apart without storing the token again. */
function sessionTag(token: string | null): string {
  let hash = 5381
  for (const ch of token ?? '') hash = ((hash * 33) ^ ch.charCodeAt(0)) >>> 0
  return hash.toString(36)
}

function hintAlreadyApplied(token: string | null): boolean {
  try {
    return sessionStorage.getItem(ORG_HINT_SESSION_KEY) === sessionTag(token)
  } catch {
    return false
  }
}

function markHintApplied(token: string | null): void {
  try {
    sessionStorage.setItem(ORG_HINT_SESSION_KEY, sessionTag(token))
  } catch {
    // Storage blocked: the hint is then applied once per page load.
  }
}

export function OrgProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { isAuthenticated, token } = useAuth()
  const me = useMe({ enabled: isAuthenticated })
  const [activeOrgId, setActiveOrgId] = useState<string | null>(
    () => localStorage.getItem(ACTIVE_ORG_KEY),
  )
  const [organizations, setOrgsState] = useState<OrgSummary[]>([])

  const switchOrg = useCallback(
    (orgId: string) => {
      localStorage.setItem(ACTIVE_ORG_KEY, orgId)
      setActiveOrgId(orgId)
      // Invalidate all queries so they refetch with the new org header
      queryClient.invalidateQueries()
    },
    [queryClient],
  )

  const applyOrganizations = useCallback((orgs: OrgSummary[], currentOrgId?: string) => {
    setOrgsState(orgs)
    const stored = localStorage.getItem(ACTIVE_ORG_KEY)
    const candidateId = currentOrgId || stored
    const isValid = candidateId && orgs.some((o) => o.id === candidateId)
    if (isValid) {
      if (candidateId !== stored) {
        localStorage.setItem(ACTIVE_ORG_KEY, candidateId)
      }
      setActiveOrgId(candidateId)
    } else if (orgs.length > 0) {
      // Auto-select first org for portal users
      localStorage.setItem(ACTIVE_ORG_KEY, orgs[0].id)
      setActiveOrgId(orgs[0].id)
    } else {
      // In no organisation: nothing to send as X-Org-Id. A stored id
      // here names one they were removed from, or one that was deleted.
      localStorage.removeItem(ACTIVE_ORG_KEY)
      setActiveOrgId(null)
    }
  }, [])

  // `/me`'s org_id is honoured once per session, on its first load, so a
  // later refetch (after a rename, say) or a reload does not override the
  // person's own choice. Keyed on the token: signing in again is a new session.
  const hintAppliedFor = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (!me.data?.organizations) return
    const applied = hintAppliedFor.current === token || hintAlreadyApplied(token)
    applyOrganizations(me.data.organizations, applied ? undefined : (me.data.org_id ?? undefined))
    hintAppliedFor.current = token
    markHintApplied(token)
  }, [me.data, token, applyOrganizations])

  const activeOrg = useMemo(
    () => organizations.find((o) => o.id === activeOrgId) ?? null,
    [organizations, activeOrgId],
  )

  const value = useMemo<OrgContextValue>(
    () => ({ activeOrgId, activeOrg, organizations, switchOrg }),
    [activeOrgId, activeOrg, organizations, switchOrg],
  )

  return <OrgContext.Provider value={value}>{children}</OrgContext.Provider>
}
