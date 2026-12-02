/**
 * The desktop app's and the CLI's sign-in hand-off, in the signed-out frame.
 *
 * Flow:
 * 1. CLI starts a local HTTP server and opens the browser to:
 *    /cli-auth?port=XXXX
 * 2. If not logged in, AuthRoute redirects to /login, which redirects
 *    back here after auth (via returnTo query param).
 * 3. This page fetches the user's orgs from /portal/me.
 * 4. Single org → auto-select.  Multiple → user picks.
 * 5. Calls POST /v1/cli/token with the selected org_id to get an org-scoped JWT.
 * 6. Redirects to http://127.0.0.1:{port}/callback?code=... so the CLI
 *    can exchange it. A *code*, not the token: this line is a browser
 *    navigation, and a token in a navigation is in the address bar and
 *    the history for as long as the profile lives. F107 removed exactly
 *    that from the browser sign-in redirect and this path kept it — a
 *    working org-scoped 30-day credential, in history, on every desktop
 *    login. F124.
 */

import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useQuery, useMutation } from '@tanstack/react-query'
import client from '../api/client'
import type { CLITokenResponse, UserMe, OrgSummary } from '../types'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Icon } from '../ui/Icon'

export function CLIAuthPage() {
  const [searchParams] = useSearchParams()
  const port = searchParams.get('port')
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The organisation picked, so its row shows the spinner.
  const [chosen, setChosen] = useState<string | null>(null)

  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 0,
  })

  const orgs = meQuery.data?.organizations ?? []

  const tokenMutation = useMutation({
    mutationFn: (orgId: string) =>
      client
        .post<CLITokenResponse>('/cli/token', { org_id: orgId })
        .then((r) => r.data),
    onSuccess: (data) => {
      if (!port) {
        setError('Missing callback port — please restart the CLI login flow.')
        return
      }
      setDone(true)
      // 127.0.0.1 rather than localhost. The CLI's callback server binds
      // 127.0.0.1, and `localhost` resolves to ::1 first on a dual-stack
      // machine — which is a connection refused, on a step the user
      // cannot retry without starting the whole login again.
      window.location.href = `http://127.0.0.1:${port}/callback?code=${encodeURIComponent(data.handoff_code)}`
    },
    onError: () => {
      setError('Failed to generate CLI token. Please try again.')
    },
  })

  const handleSelect = (orgId: string) => {
    if (tokenMutation.isPending) return
    setChosen(orgId)
    tokenMutation.mutate(orgId)
  }

  // Auto-select if single org. Only from idle: once the mutation has run,
  // succeeded or failed, a refetch of /portal/me must not fire it again.
  const onlyOrgId = orgs.length === 1 ? orgs[0].id : null
  const { mutate, isIdle } = tokenMutation
  useEffect(() => {
    if (onlyOrgId && isIdle) mutate(onlyOrgId)
  }, [onlyOrgId, isIdle, mutate])

  // ── Error: missing port ──
  //
  // Below every hook, not above them. This return used to sit before
  // the page's later hooks, so the number of hooks React saw
  // depended on whether `?port=` was present — and that is not a
  // hypothetical: `port` comes from the search params, so navigating
  // from `/cli-auth?port=51234` to `/cli-auth` re-renders this same
  // component instance with one fewer hook and React throws "Rendered
  // fewer hooks than expected". Every conditional return has to come
  // after the last hook call, which is why this one is here and not
  // where it reads most naturally.
  if (!port) {
    return (
      <AuthShell title="This link is incomplete" subtitle="Start the sign-in again from igni (type /login)." />
    )
  }

  // ── Success ──
  if (done) {
    return (
      <AuthShell title="You're connected" subtitle="Go back to igni. You can close this tab." bare>
        <div role="status" style={{ display: 'flex', justifyContent: 'center' }}>
          <span className="entity-glyph" aria-hidden="true">
            <Icon name="check" />
          </span>
        </div>
      </AuthShell>
    )
  }

  // ── Loading ──
  if (meQuery.isLoading || (orgs.length <= 1 && !error)) {
    return (
      <AuthShell title="Connecting…" subtitle="Linking igni on this computer to your account." bare>
        <div className="page-loading" role="status">
          <span className="ui-spinner" aria-hidden="true" />
          Connecting…
        </div>
      </AuthShell>
    )
  }

  // ── Organisation choice ──
  return (
    <AuthShell
      title="Connect igni to an organisation"
      subtitle="Choose where the desktop app and command line will work."
      footer="A one-time code is handed to igni on this computer."
      bare
    >
      {error && <Banner title={error} onDismiss={() => setError(null)} />}
      <div className="form-stack" role="list" aria-label="Organisations">
        {orgs.map((org: OrgSummary) => (
          <div role="listitem" key={org.id}>
            <button type="button" className="entity-card" onClick={() => handleSelect(org.id)} disabled={tokenMutation.isPending}>
              <span className="entity-glyph" aria-hidden="true">
                {org.display_name.charAt(0).toUpperCase()}
              </span>
              <span className="entity-body">
                <span className="entity-name">{org.display_name}</span>
                <span className="entity-meta">{org.role === 'admin' ? 'Admin' : 'Member'}</span>
              </span>
              <span className="entity-side" aria-hidden="true">
                {tokenMutation.isPending && chosen === org.id ? <span className="ui-spinner" /> : <Icon name="chevronRight" />}
              </span>
            </button>
          </div>
        ))}
      </div>
    </AuthShell>
  )
}
