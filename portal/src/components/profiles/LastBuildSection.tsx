/**
 * A profile's last layer build: ready or failed, when and where, what it
 * dropped, and its build log. A failed build (not a refused one) offers
 * Rebuild: Fleet builds the same layer again once the cause is gone (a full
 * disk on the builder, a mirror that was down).
 */

import type { RefObject } from 'react'

import type { LastLayerBuild } from '../../types'
import { Button } from '../../ui/Button'
import { formatExact, formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { StatusChip } from '../../ui/StatusChip'
import { countOf } from '../../utils/plural'

const REFUSAL: Record<'R3' | 'R5', string> = {
  R5: 'Refused: it changes privileged paths the profile does not list',
  R3: "Refused by the server's build rules",
}

/** Asking for a failed build to be run again. */
export interface RebuildAction {
  /** When it was last asked (`layer_rebuild_at`); null when never. */
  askedAt: string | null | undefined
  onRebuild: () => void
  pending: boolean
  error: string | null
}

export function LastBuildSection({
  build,
  packagesVersion,
  logRef,
  rebuild,
}: {
  build: LastLayerBuild | null | undefined
  /** The profile's packages version now, to say when the build was of an earlier one. */
  packagesVersion: string
  logRef: RefObject<HTMLDetailsElement | null>
  rebuild?: RebuildAction
}) {
  if (!build) {
    return (
      <DetailSection title="Last build">
        <p className="help-line">No build of this profile's layer has been reported yet.</p>
      </DetailSection>
    )
  }
  const ready = build.state === 'ready'
  const building = build.state === 'building'
  const asked = rebuild?.askedAt && Date.parse(rebuild.askedAt) > Date.parse(build.at) ? rebuild.askedAt : null
  const canRebuild = !ready && !building && !build.refused && rebuild !== undefined && !asked
  const since = build.started_at ?? build.at
  return (
    <DetailSection
      title="Last build"
      actions={
        <StatusChip status={ready ? 'ok' : building ? 'live' : 'broken'}>
          {ready ? 'Ready' : building ? 'Building' : build.refused ? 'Refused' : 'Failed'}
        </StatusChip>
      }
    >
      {building && (
        <p className="help-line">
          Building now, started{' '}
          <time dateTime={since} title={formatExact(since)}>
            {formatRelative(since)}
          </time>
          {build.step ? ` (${build.step})` : ''}.
        </p>
      )}
      <dl className="build-facts">
        <dt>{building ? 'Started' : 'When'}</dt>
        <dd>
          <time dateTime={building ? since : build.at} title={formatExact(building ? since : build.at)}>
            {formatRelative(building ? since : build.at)}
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
      {asked && (
        <p className="help-line">
          Rebuild asked{' '}
          <time dateTime={asked} title={formatExact(asked)}>
            {formatRelative(asked)}
          </time>
          ; the new build shows here once the server reports it.
        </p>
      )}
      {canRebuild && (
        <div className="build-rebuild">
          <p className="help-line">Fixed what made it fail, such as a full disk or a mirror that was down? Build the same layer again.</p>
          <Button size="sm" onClick={rebuild.onRebuild} disabled={rebuild.pending}>
            {rebuild.pending ? 'Asking…' : 'Rebuild'}
          </Button>
          {rebuild.error && <p className="card-problem">{rebuild.error}</p>}
        </div>
      )}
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
