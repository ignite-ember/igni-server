/**
 * The super admin's strip: this server at a glance, across every
 * organisation. Organisations and people, model health, the limits every
 * workspace and agent turn gets, and the server's own warnings.
 */

import { countOf } from '../../utils/plural'
import { Link } from 'react-router-dom'

import type { DeploymentOrg, InferenceStatus, PlatformRunCaps, PlatformVmCaps } from '../../types'
import { StatusDot } from '../../ui/StatusDot'
import { teamAiStatus } from '../inference/teamAiStatus'
import { connectionsLine } from './homeData'

interface ServerStripProps {
  orgs: DeploymentOrg[] | undefined
  inference: InferenceStatus | undefined
  vmCaps: PlatformVmCaps | undefined
  runCaps: PlatformRunCaps | undefined
  notices: string[] | undefined
  /** Profiles of this organisation that ask for more than the server allows. */
  overLimit: number | null
}

const gb = (mib: number) => `${Math.round((mib / 1024) * 10) / 10} GB`

function Tile({ label, to, children }: { label: string; to?: string; children: React.ReactNode }) {
  const inner = (
    <>
      <span className="tile-label">{label}</span>
      <span className="home-server-value">{children}</span>
    </>
  )
  return to ? (
    <Link className="tile home-server-tile" to={to}>
      {inner}
    </Link>
  ) : (
    <div className="tile home-server-tile">{inner}</div>
  )
}

export function ServerStrip({ orgs, inference, vmCaps, runCaps, notices, overLimit }: ServerStripProps) {
  const people = orgs?.reduce((s, o) => s + o.members, 0)
  const ai = inference ? teamAiStatus(inference) : null
  const turn = runCaps?.effective
  return (
    <section className="home-server" aria-labelledby="home-server">
      <h2 id="home-server" className="scope-strip home-server-title">
        This server · every organisation
      </h2>
      <div className="tiles home-server-tiles">
        <Tile label="Organisations" to="/organisations">
          {orgs ? (
            <>
              <strong className="home-num">{orgs.length}</strong>
              <span className="muted small">{countOf(people ?? 0, 'person', 'people')}</span>
            </>
          ) : (
            '—'
          )}
        </Tile>
        <Tile label="Model connections" to="/inference">
          {ai && inference ? (
            <>
              <StatusDot status={ai.status}>{ai.word}</StatusDot>
              <span className="muted small">{connectionsLine(inference.nodes)}</span>
            </>
          ) : (
            '—'
          )}
        </Tile>
        <Tile label="Server limits" to="/inference?tab=limits">
          {vmCaps || turn ? (
            <>
              {vmCaps && (
                <span className="small">
                  {gb(vmCaps.max_memory_mib)} · {countOf(vmCaps.max_vcpus, 'CPU')}
                  {vmCaps.max_volume_gib ? ` · ${vmCaps.max_volume_gib} GB` : ''} per workspace
                </span>
              )}
              {turn && (
                <span className="small">
                  {countOf(turn.max_tool_calls, 'step')} · {Math.round(turn.max_turn_seconds / 60)} min per agent turn
                </span>
              )}
              {overLimit !== null && (
                <span className={overLimit > 0 ? 'small home-warn' : 'muted small'}>
                  {overLimit > 0 ? `${countOf(overLimit, 'profile')} here ${overLimit === 1 ? 'asks' : 'ask'} for more` : 'Every profile here fits'}
                </span>
              )}
            </>
          ) : (
            '—'
          )}
        </Tile>
        <Tile label="Server warnings">
          {notices ? (
            notices.length === 0 ? (
              <StatusDot status="ok">None</StatusDot>
            ) : (
              <StatusDot status="attention">{countOf(notices.length, 'warning')}</StatusDot>
            )
          ) : (
            '—'
          )}
        </Tile>
      </div>
      {notices && notices.length > 0 && (
        <ul className="home-server-notices" aria-label="Server warnings">
          {notices.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
    </section>
  )
}
