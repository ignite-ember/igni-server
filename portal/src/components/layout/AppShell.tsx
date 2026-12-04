import { useEffect, useRef } from 'react'
import { Outlet, useLocation } from 'react-router-dom'

import { useMe } from '../../hooks/useMe'
import { DeploymentBanner } from './DeploymentBanner'
import { LicenceBanner } from './LicenceBanner'
import { NoOrganisation } from './NoOrganisation'
import { Sidebar } from './Sidebar'

/** Pages that are about the account or the server, not an organisation. */
const WITHOUT_AN_ORGANISATION = ['/settings', '/super-admins', '/organisations', '/platform']

/** Pages a super admin needs in no organisation too: approving extensions is the server's. */
const SERVER_PARTS_FOR_A_SUPER_ADMIN = ['/extensions']

/** The signed-in frame: the sidebar, then the page in its centred column. */
export function AppShell() {
  const location = useLocation()
  const meQuery = useMe()
  const paneRef = useRef<HTMLElement>(null)

  // The pane is the only scroller: a new page starts at its top, and the
  // pane takes focus so PageUp, PageDown and Space scroll it straight away.
  useEffect(() => {
    const pane = paneRef.current
    if (!pane) return
    pane.scrollTop = 0
    if (!pane.contains(document.activeElement)) pane.focus({ preventScroll: true })
  }, [location.pathname])
  const inNoOrganisation = meQuery.data !== undefined && (meQuery.data.organizations ?? []).length === 0
  const isSuperAdmin = meQuery.data?.is_super_admin === true
  const pageNeedsOne =
    !WITHOUT_AN_ORGANISATION.some((path) => location.pathname.startsWith(path)) &&
    !(isSuperAdmin && SERVER_PARTS_FOR_A_SUPER_ADMIN.some((path) => location.pathname.startsWith(path)))

  return (
    <div className="shell">
      <Sidebar />
      <main ref={paneRef} className="shell-main" tabIndex={-1}>
        <DeploymentBanner isSuperAdmin={meQuery.data?.is_super_admin === true} />
        <LicenceBanner />
        {inNoOrganisation && pageNeedsOne ? (
          <NoOrganisation isSuperAdmin={meQuery.data?.is_super_admin === true} />
        ) : (
          <Outlet />
        )}
      </main>
    </div>
  )
}
