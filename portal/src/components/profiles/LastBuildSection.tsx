/** A profile's last layer build: ready or failed, when and where, what it dropped, and its build log. */

import type { RefObject } from 'react'

import type { LastLayerBuild } from '../../types'
import { formatExact, formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { StatusChip } from '../../ui/StatusChip'
import { countOf } from '../../utils/plural'

const REFUSAL: Record<'R3' | 'R5', string> = {
  R5: 'Refused: it changes privileged paths the profile does not list',
  R3: "Refused by the server's build rules",
}

export function LastBuildSection({
  build,
  packagesVersion,
  logRef,
}: {
  build: LastLayerBuild | null | undefined
  /** The profile's packages version now, to say when the build was of an earlier one. */
  packagesVersion: string
  logRef: RefObject<HTMLDetailsElement | null>
}) {
  if (!build) {
    return (
      <DetailSection title="Last build">
        <p className="help-line">No build of this profile's layer has been reported yet.</p>
      </DetailSection>
    )
  }
  const ready = build.state === 'ready'
  return (
    <DetailSection
      title="Last build"
      actions={<StatusChip status={ready ? 'ok' : 'broken'}>{ready ? 'Ready' : build.refused ? 'Refused' : 'Failed'}</StatusChip>}
    >
      <dl className="build-facts">
        <dt>When</dt>
        <dd>
          <time dateTime={build.at} title={formatExact(build.at)}>
            {formatRelative(build.at)}
          </time>
        </dd>
        {build.node && (
          <>
            <dt>Where</dt>
            <dd>{build.node}</dd>
          </>
        )}
        <dt>Layer</dt>
        <dd>
          <code>{build.layer_id}</code>
        </dd>
      </dl>
      {build.refused && <p className="card-problem">{REFUSAL[build.refused]}</p>}
      {build.packages_version !== packagesVersion && (
        <p className="help-line">It was built from earlier packages or setup script; the next build uses what the profile says now.</p>
      )}
      {build.dropped.length > 0 && (
        <details className="disclosure">
          <summary>{countOf(build.dropped.length, 'file')} left out of the layer</summary>
          <ul className="build-paths">
            {build.dropped.map((path) => (
              <li key={path}>
                <code>{path}</code>
              </li>
            ))}
          </ul>
        </details>
      )}
      {build.reason && (
        <details className="disclosure" id="build-log" ref={logRef}>
          <summary>Build log</summary>
          <pre className="build-log">{build.reason}</pre>
        </details>
      )}
    </DetailSection>
  )
}
