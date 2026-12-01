import { Outlet, useLocation } from 'react-router-dom'

import { useMe } from '../../hooks/useMe'
import { DeploymentBanner } from './DeploymentBanner'
import { LicenceBanner } from './LicenceBanner'
import { NoOrganisation } from './NoOrganisation'
import { Sidebar } from './Sidebar'

/** Pages that are about the account or the server, not an organisation. */
const WITHOUT_AN_ORGANISATION = ['/settings', '/super-admins', '/organisations', '/services']

/** The signed-in frame: the sidebar, then the page in its centred column. */
export function AppShell() {
  const location = useLocation()
  const meQuery = useMe()
  const inNoOrganisation = meQuery.data !== undefined && (meQuery.data.organizations ?? []).length === 0
  const pageNeedsOne = !WITHOUT_AN_ORGANISATION.some((path) => location.pathname.startsWith(path))

  return (
    <div className="shell">
      <Sidebar />
      <main className="shell-main">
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
