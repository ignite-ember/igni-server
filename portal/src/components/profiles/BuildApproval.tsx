/**
 * The box a refused build leaves in a profile's Privileged changes: which
 * packages changed which privileged paths, when and where the build was
 * refused, and — for a super admin — one button that adds exactly those
 * paths. An org admin sees the same box, waiting for a super admin.
 */

import { useState } from 'react'

import type { LastLayerBuild, NeededPrivilegedPath } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { formatExact, formatRelative } from '../../ui/dates'
import { countOf } from '../../utils/plural'
import { areaOf, packagesOf } from './privilegedAreas'

/** "ssl-cert", "ssl-cert and nginx", "ssl-cert, nginx and 2 more". */
function listOf(names: string[], max = 3): string {
  if (names.length <= 1) return names.join('')
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`
}

export function BuildApproval({
  build,
  waiting,
  isSuperAdmin,
  approving,
  error,
  onApprove,
  onShowLog,
}: {
  build: LastLayerBuild
  waiting: NeededPrivilegedPath[]
  isSuperAdmin: boolean
  approving: boolean
  error: string | null
  onApprove: (paths: string[]) => void
  /** Opens the build log in the Last build section. */
  onShowLog: () => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const changes = countOf(waiting.length, 'change')

  if (collapsed) {
    return (
      <div className="build-approval build-approval--collapsed" role="note" aria-label="Waiting privileged changes">
        <span>
          The last build was refused: {changes} {isSuperAdmin ? 'to review' : "waiting for a super admin's approval"}.
        </span>
        <Button size="sm" variant="ghost" onClick={() => setCollapsed(false)}>
          Show
        </Button>
      </div>
    )
  }

  return (
    <section className="build-approval" aria-label="Refused build">
      <h3 className="build-approval-title">The last build of this profile&apos;s layer was refused</h3>
      <p className="build-approval-lead">
        {listOf(packagesOf(waiting))} {waiting.length === 1 ? 'changes a privileged path' : 'change privileged paths'} this profile
        does not list. The layer is built only once a super admin approves {waiting.length === 1 ? 'it' : 'them'}.
      </p>
      <ul className="build-approval-paths" aria-label="Paths waiting for approval">
        {waiting.map((needed) => (
          <li key={needed.path}>
            <code>{needed.path}</code>
            <span className="build-approval-area">{areaOf(needed.path)}</span>
            <span className="build-approval-owner">{needed.package ? `from ${needed.package}` : 'made by the setup script'}</span>
          </li>
        ))}
      </ul>
      <p className="build-approval-when small faint">
        Refused <time dateTime={build.at} title={formatExact(build.at)}>{formatRelative(build.at)}</time>
        {build.node && <> on {build.node}</>}.{' '}
        {build.reason && (
          <button type="button" className="link-button" onClick={onShowLog}>
            Read the build log
          </button>
        )}
      </p>
      {error && <Banner title="Not approved">{error}</Banner>}
      <div className="build-approval-actions">
        {isSuperAdmin ? (
          <Button variant="primary" busy={approving} onClick={() => onApprove(waiting.map((w) => w.path))}>
            {waiting.length === 1 ? 'Approve this change' : `Approve these ${changes}`}
          </Button>
        ) : (
          <span className="build-approval-waiting">Waiting for a super admin&apos;s approval</span>
        )}
        <Button variant="ghost" onClick={() => setCollapsed(true)}>
          Not now
        </Button>
      </div>
    </section>
  )
}
