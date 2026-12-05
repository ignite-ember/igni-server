/**
 * Everything an extension's manifest says it adds, touches, ships and
 * takes over in igni, laid out for the super admin who reads it before
 * approving the service that ships it.
 */

import { Fragment, type ReactNode } from 'react'

import {
  describeHints,
  ExtensionManifest,
  ExtensionPluginContents,
  type ManifestPackaging,
  type ManifestPromptEdit,
} from '../../lib/extensionManifest'
import type { ExtensionReview, ServiceExtensionDetail } from '../../types'
import { Banner } from '../../ui/Banner'
import { Callout } from '../../ui/Callout'
import { Chip } from '../../ui/Chip'
import { formatExact, formatRelative } from '../../ui/dates'
import './extensionContents.css'

const PACKAGING_LABEL: Record<ManifestPackaging['kind'], string> = {
  python: 'A Python package igni installs from the wheels in the bundle and runs on each machine',
  sidecar: 'A container image igni runs on each machine',
  endpoint: 'A service somebody else runs, which igni connects to',
  dev: 'A command run from a source checkout — development only',
}

const WORKSPACE_LABEL = {
  none: "None — it cannot see people's projects",
  read: "Reads people's projects",
  write: "Reads and changes people's projects",
} as const

/** Host grants worth a word beyond their name. */
const HOST_GRANT_NOTE: Record<string, string> = {
  decide: "Asks igni's local decision model about text it sends. Runs on the machine; nothing leaves it.",
  links: "Opens https links in the person's browser.",
}

const PLATFORM_LABEL: Record<string, string> = {
  any: 'Every platform',
  'macos-arm64': 'macOS (Apple silicon)',
  'linux-x86_64': 'Linux x86_64',
  'windows-x86_64': 'Windows x86_64',
}

/** `158822080` → `151.5 MB`. */
function shownSize(bytes: number | null): string {
  if (bytes === null) return 'size not stated'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** A setting's default as written in the manifest, so a string and a boolean read differently. */
function shownDefault(value: unknown): string {
  return value === undefined ? 'none' : JSON.stringify(value)
}

/** A `section` with a heading other parts of the page and tests can name it by. */
function Section({ id, title, caption, children }: { id: string; title: string; caption?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="detail-section service-section">
      <div className="sd-col sd-col--loose">
        <div className="sd-col">
          <h2 className="detail-section-title" id={id}>
            {title}
          </h2>
          {caption && (
            <span className="small muted">
              {caption}
            </span>
          )}
        </div>
        {children}
      </div>
    </section>
  )
}

/** One kind of thing inside a section: a small heading, then the list or "None". */
function Part({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <div className="sd-col">
      <h3 className="service-part-heading">
        {title}
      </h3>
      {count === 0 ? (
        <span className="small muted">
          None
        </span>
      ) : (
        <ul className="service-list" aria-label={title}>
          {children}
        </ul>
      )}
    </div>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="service-code">{children}</code>
}

function Facts({ label, rows }: { label: string; rows: [string, ReactNode][] }) {
  return (
    <dl className="service-facts" aria-label={label}>
      {rows.map(([term, value]) => (
        <Fragment key={term}>
          <dt>{term}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

function NotStated() {
  return <span className="muted">Not stated</span>
}

function WhatItIs({ extension, manifest }: { extension: ServiceExtensionDetail; manifest: ExtensionManifest }) {
  const packaging = manifest.packaging
  return (
    <Section id="extension-what" title="What it is">
      <Facts
        label="What it is"
        rows={[
          ['Name', extension.name],
          ['ID', <Code>{extension.extension_id}</Code>],
          ['Version', extension.version],
          ['Vendor', manifest.vendor ?? <NotStated />],
          ['Description', extension.description || <NotStated />],
          ['Trust', manifest.trust ? `${manifest.trust}, as its author labels it` : <NotStated />],
          ['igni contract', manifest.contract ? <Code>{manifest.contract}</Code> : <NotStated />],
          [
            'How it runs',
            packaging ? (
              <div className="sd-col sd-col--tight">
                <span>{PACKAGING_LABEL[packaging.kind]}</span>
                {packaging.details.map((detail) => (
                  <span className="small" key={detail.label}>
                    {detail.label}: <Code>{detail.value}</Code>
                  </span>
                ))}
              </div>
            ) : (
              <NotStated />
            ),
          ],
          ['SHA-256', <Code>{extension.sha256}</Code>],
          ['Published', <span title={formatExact(extension.published_at)}>{formatRelative(extension.published_at)}</span>],
        ]}
      />
    </Section>
  )
}

function WhatItAdds({ manifest }: { manifest: ExtensionManifest }) {
  const { pages, menu, commands, indicators, settings } = manifest
  return (
    <Section id="extension-adds" title="What it adds to igni" caption="What people see in igni once it is installed.">
      <Part title="Pages" count={pages.length}>
        {pages.map((page) => (
          <li key={page.kind}>
            <div className="sd-row">
              <span className="sd-strong">{page.label}</span>
              <Code>{page.kind}</Code>
              {page.sidebar && <Chip>In the sidebar</Chip>}
            </div>
          </li>
        ))}
      </Part>
      <Part title="Menu entries" count={menu.length}>
        {menu.map((entry) => (
          <li key={`${entry.label}-${entry.command ?? ''}`}>
            <span className="sd-strong">{entry.label}</span>
            {entry.command && (
              <>
                {' '}
                <Code>{entry.command}</Code>
              </>
            )}
            {entry.desc && <span className="muted"> — {entry.desc}</span>}
          </li>
        ))}
      </Part>
      <Part title="Commands" count={commands.length}>
        {commands.map((command) => (
          <li key={command.command}>
            <Code>{command.command}</Code>
            {command.desc && <span className="muted"> — {command.desc}</span>}
          </li>
        ))}
      </Part>
      <Part title="Status indicators" count={indicators.length}>
        {indicators.map((indicator) => (
          <li key={indicator.id}>
            <div className="sd-col sd-col--tight">
              <div className="sd-row">
                <span className="sd-strong">{indicator.label}</span>
                <Code>{indicator.id}</Code>
              </div>
              <span className="small muted">
                {[
                  indicator.opens ? `Opens ${indicator.opens}` : null,
                  indicator.intervalSeconds !== null ? `refreshes every ${indicator.intervalSeconds} seconds` : null,
                ]
                  .filter(Boolean)
                  .join('; ') || 'Shown in the status bar'}
              </span>
            </div>
          </li>
        ))}
      </Part>
      <Part title="Settings" count={settings.length}>
        {settings.map((setting) => (
          <li key={setting.key}>
            <div className="sd-col sd-col--tight">
              <div className="sd-row">
                <span className="sd-strong">{setting.label ?? setting.key}</span>
                <Code>{setting.key}</Code>
                {setting.type && <Chip>{setting.type}</Chip>}
              </div>
              <span className="small muted">
                Default: <Code>{shownDefault(setting.default)}</Code>
              </span>
            </div>
          </li>
        ))}
      </Part>
    </Section>
  )
}

function WhatItMayTouch({ manifest }: { manifest: ExtensionManifest }) {
  const p = manifest.permissions
  return (
    <Section
      id="extension-touches"
      title="What it may touch"
      caption="Declared by the extension. igni enforces what its pages and the agent may reach on each machine; its own process is the service's code, and is trusted rather than confined."
    >
      <Facts
        label="Workspace"
        rows={[
          ['Workspace', WORKSPACE_LABEL[p.workspace]],
          ...(p.workspace !== 'none'
            ? ([['Within', p.workspacePaths.length > 0 ? <Code>{p.workspacePaths.join(', ')}</Code> : 'The whole project']] as [
                string,
                ReactNode,
              ][])
            : []),
        ]}
      />
      <div className="sd-col">
        <Part title="Network egress" count={p.egress.length}>
          {p.egress.map((host) => (
            <li key={host}>
              <Code>{host}</Code>
            </li>
          ))}
        </Part>
        <span className="small muted">
          What its pages may connect to, besides its own service — igni sets their content security policy from this
          list. Its process on each machine is not limited by it: approving this service is trusting its code.
        </span>
      </div>
      <Part title="Secrets" count={p.secrets.length}>
        {p.secrets.map((secret) => (
          <li key={secret}>
            <Code>{secret}</Code>
          </li>
        ))}
      </Part>
      <div className="sd-col">
        <Part title="Tools for the agent" count={p.tools.length}>
          {p.tools.map((tool) => (
            <li key={tool.name}>
              <div className="sd-row">
                <Code>{tool.name}</Code>
                <span className="small muted">
                  {describeHints(tool) ?? 'does not state all four hints'}
                </span>
              </div>
            </li>
          ))}
        </Part>
        {p.tools.length > 0 && (
          <span className="small muted">
            {p.toolAudience === 'own-agents'
              ? 'Only the agents in its own plugin may call these.'
              : 'Any agent may call these.'}
          </span>
        )}
      </div>
      <Part title="What it may reach in igni" count={p.host.length}>
        {p.host.map((grant) => (
          <li key={grant}>
            <div className="sd-row">
              <Code>{grant}</Code>
              {HOST_GRANT_NOTE[grant] && (
                <span className="small muted">
                  {HOST_GRANT_NOTE[grant]}
                </span>
              )}
            </div>
          </li>
        ))}
      </Part>
      <Part title="igni's hook events it answers" count={p.hooks.length}>
        {p.hooks.map((hook) => (
          <li key={hook.event}>
            <div className="sd-row">
              <Code>{hook.event}</Code>
              <span className="small muted">
                {hook.decides
                  ? 'Asked before it happens: may stop it, or change it.'
                  : 'Told when it happens; nothing waits on it.'}
              </span>
            </div>
          </li>
        ))}
      </Part>
      <Part title="Events it is told about" count={p.events.length}>
        {p.events.map((event) => (
          <li key={event}>
            <Code>{event}</Code>
          </li>
        ))}
      </Part>
      <Part title="Calls its pages may make" count={p.rpc.length}>
        {p.rpc.map((method) => (
          <li key={method}>
            <div className="sd-row">
              <Code>{method}</Code>
              {manifest.reachesIgni(method) && <Chip tone="attention">igni&apos;s own data</Chip>}
            </div>
          </li>
        ))}
      </Part>
    </Section>
  )
}

function WhatItShips({ manifest }: { manifest: ExtensionManifest }) {
  const assets = manifest.assets
  return (
    <Section
      id="extension-ships"
      title="What it ships"
      caption="Files it runs that are not Python, carried beside its bundle so a machine with no network can install it. Each is pinned by size and SHA-256 in the signed manifest, checked here on upload and again on every machine; a machine downloads only its own platform's."
    >
      <Part title="Assets" count={assets.length}>
        {assets.map((asset) => (
          <li key={`${asset.name}-${asset.platform}`}>
            <div className="sd-col sd-col--tight">
              <div className="sd-row">
                <span className="sd-strong">{asset.name}</span>
                <span className="muted">{PLATFORM_LABEL[asset.platform] ?? asset.platform}</span>
                <Code>{asset.file}</Code>
                <span className="small muted">
                  {shownSize(asset.size)}
                  {asset.unpack ? ', unpacked on install' : ''}
                </span>
              </div>
              <span className="small muted">
                SHA-256 <Code>{asset.sha256 ?? 'not stated'}</Code>
                {asset.source && (
                  <>
                    {' '}
                    from <Code>{asset.source}</Code>
                  </>
                )}
              </span>
            </div>
          </li>
        ))}
      </Part>
    </Section>
  )
}

function ItsPlugin({ plugin }: { plugin: ExtensionPluginContents }) {
  return (
    <Section
      id="extension-plugin"
      title="Its plugin"
      caption="Agents and skills it adds to igni, under its own name. They never take the place of igni's own — that is a stand-in, listed with what it changes in igni's prompts."
    >
      <Part title="Agents" count={plugin.agents.length}>
        {plugin.agents.map((agent) => (
          <li key={agent.file ?? agent.name}>
            <div className="sd-col sd-col--tight">
              <div className="sd-row">
                <span className="sd-strong">{agent.name}</span>
                <Chip>New agent</Chip>
              </div>
              {agent.description && <span className="small">{agent.description}</span>}
              {agent.file && (
                <span className="small muted">
                  <Code>{agent.file}</Code>
                </span>
              )}
            </div>
          </li>
        ))}
      </Part>
      <Part title="Skills" count={plugin.skills.length}>
        {plugin.skills.map((skill) => (
          <li key={skill.name}>
            <div className="sd-col sd-col--tight">
              <span className="sd-strong">{skill.name}</span>
              {skill.description && <span className="small">{skill.description}</span>}
            </div>
          </li>
        ))}
      </Part>
    </Section>
  )
}

/** "while `index-covers-head` holds", for a contribution that waits on a condition. */
function While({ when }: { when: string | null }) {
  if (!when) return null
  return (
    <span className="small muted">
      {' '}
      — only while <Code>{when}</Code> holds
    </span>
  )
}

function From({ source, from }: { source: string | null; from: string | null }) {
  if (!source && !from) return null
  return (
    <span className="small muted">
      {' '}
      — from {source === 'tool' ? 'its tool' : (source ?? 'its')} {from && <Code>{from}</Code>}
    </span>
  )
}

/** `main`, `plan_mode`, `agent:explorer`, as a person reads them. */
function promptName(target: string): string {
  if (target === 'main') return "igni's main prompt"
  if (target === 'plan_mode') return 'what igni tells the agent about plan mode'
  return `the ${target.slice('agent:'.length)} agent`
}

/** One edit, as a sentence: what it does, and where. */
function editSentence(edit: ManifestPromptEdit): string {
  if (edit.op === 'replace') return `replaces the section ${edit.section}`
  if (edit.op === 'insert') return `adds the section ${edit.name} ${edit.position} ${edit.section}`
  return `adds the section ${edit.name} at the end`
}

function WhatItDoesToThePrompts({ manifest, plugin }: { manifest: ExtensionManifest; plugin: ExtensionPluginContents }) {
  const { overrides, edits } = manifest.prompt
  const described = new Map(plugin.agentOverrides.map((entry) => [entry.agent, entry]))
  const targets = [...new Set(edits.map((edit) => edit.target))]
  return (
    <Section
      id="extension-prompt"
      title="What it changes in igni's prompts"
      caption="Per prompt — the main prompt, plan mode, any agent — an extension either overrides it whole or edits it. Edits from several extensions stack, in the priority order on the Extensions page; another extension's override is the new starting point, and an edit aimed at a section that override does not have is left out."
    >
      <Part title="Prompts it overrides" count={overrides.length}>
        {overrides.map((override) => {
          const agent = override.target.startsWith('agent:') ? described.get(override.target.slice('agent:'.length)) : undefined
          return (
            <li key={override.target} className="service-replaces">
              <div className="sd-col sd-col--tight">
                <div className="sd-row">
                  <Code>{override.target}</Code>
                  <Chip tone="attention">Its own {promptName(override.target)}</Chip>
                  {override.exclusive && <Chip tone="danger">Takes no one else&apos;s edits</Chip>}
                </div>
                {agent?.description && <span className="small">{agent.description}</span>}
                <span className="small muted">
                  Its sections: {override.sections.join(', ')}
                  <From source={override.source} from={override.from} />
                  <While when={override.when} />
                </span>
              </div>
            </li>
          )
        })}
      </Part>
      <Part title="Prompts it edits" count={edits.length}>
        {targets.map((target) => (
          <li key={target}>
            <div className="sd-col sd-col--tight">
              <Code>{target}</Code>
              {edits
                .filter((edit) => edit.target === target)
                .map((edit) => (
                  <span className="small muted" key={`${edit.op} ${edit.section} ${edit.name}`}>
                    It {editSentence(edit)}
                    <From source={edit.source} from={edit.from} />
                    <While when={edit.when} />
                  </span>
                ))}
            </div>
          </li>
        ))}
      </Part>
      <Part title="Prompt fragments" count={manifest.promptFragments.length}>
        {manifest.promptFragments.map((fragment) => (
          <li key={fragment.anchor}>
            <Code>{fragment.anchor}</Code>
            <From source={fragment.source} from={fragment.from} />
          </li>
        ))}
      </Part>
    </Section>
  )
}

/**
 * Where this extension and another want the same thing — a whole prompt, a
 * prompt section, a command, an anchor — and who has it; and the edits that
 * land nowhere because an override leaves their section out.
 *
 * Nobody gets a contested thing by arriving first, and nobody decides it
 * here: the extension higher in the priority order on the Extensions page
 * has it, on every machine, and nothing is held back. To change who has
 * it, reorder the priority.
 */
function ItsCollisions({ review }: { review: ExtensionReview }) {
  return (
    <Section
      id="extension-collisions"
      title="Where it collides with other extensions"
      caption="Things only one extension can have. Two that want the same one collide, and the one higher in the priority order on the Extensions page has it — for everybody."
    >
      {review.unknown_targets.length > 0 && (
        <Callout tone="attention">
          <strong>It names parts of igni&apos;s prompts this igni does not have</strong>
          <br />
          {`Its text for ${review.unknown_targets.join(', ')} would land nowhere.`}
        </Callout>
      )}
      {review.igni_commands.length > 0 && (
        <Banner title="It declares igni's own commands">{`igni answers ${review.igni_commands.join(', ')} itself, so the extension's never run. igni switches them off.`}</Banner>
      )}
      {review.switched_off.length > 0 && (
        <Callout tone="attention">
          <strong>It loses some of what it wants</strong>
          <br />
          {review.switched_off.map((off) => `${off.claim}: ${off.reason}`).join(' · ')}
        </Callout>
      )}
      {review.dropped.length > 0 && (
        <Callout tone="attention">
          <strong>Some of its edits land nowhere</strong>
          <br />
          {review.dropped.map((drop) => `${drop.claim}: ${drop.reason}`).join(' · ')}
        </Callout>
      )}
      {Object.keys(review.drops_others).length > 0 && (
        <Callout tone="attention">
          <strong>Its override leaves out other extensions&apos; edits</strong>
          <br />
          {Object.entries(review.drops_others)
            .map(([extension, drops]) => `${extension}: ${drops.map((drop) => drop.claim).join(', ')}`)
            .join(' · ')}
        </Callout>
      )}
      <Part title="Collisions" count={review.collisions.length}>
        {review.collisions.map((collision) => (
          <li key={`${collision.claim} ${collision.extensions.join(' ')}`}>
            <div className="sd-col">
              <div className="sd-row">
                <Code>{collision.claim}</Code>
                <span className="small">between {collision.extensions.join(', ')}</span>
              </div>
              <span className="small muted">
                {collision.winner ? `${collision.winner} has it by priority` : 'Nobody holds the whole prompt'}
                {collision.losers.length > 0 && ` — ${collision.losers.join(', ')} lose${collision.losers.length === 1 ? 's' : ''} it`}
              </span>
            </div>
          </li>
        ))}
      </Part>
    </Section>
  )
}

/** The manifest exactly as the service sent it, for whatever the sections above do not show. */
function AsSent({ manifest }: { manifest: Record<string, unknown> }) {
  return (
    <Section id="extension-manifest" title="The manifest as sent">
      <details className="service-manifest">
        <summary>Show the whole manifest</summary>
        <pre>{JSON.stringify(manifest, null, 2)}</pre>
      </details>
    </Section>
  )
}

export function TheExtension({ extension }: { extension: ServiceExtensionDetail }) {
  const manifest = new ExtensionManifest(extension.manifest)
  const plugin = new ExtensionPluginContents(extension.plugin)
  const { overrides, edits } = manifest.prompt
  const replaced = edits.filter((edit) => edit.op === 'replace').map((edit) => `${edit.target}#${edit.section}`)
  const takesOver = [
    ...overrides.map((override) => `own ${promptName(override.target)}`),
    ...(replaced.length > 0
      ? [`${replaced.length === 1 ? 'version of one section' : `versions of ${replaced.length} sections`} of igni's prompts (${replaced.join(', ')})`]
      : []),
  ]

  return (
    <div className="sd-col sd-col--loose">
      {takesOver.length > 0 && (
        <Callout tone="attention">
          <strong>It takes over part of igni</strong>
          <br />
          {`While it runs, people get its ${takesOver.join('; ')} instead of igni's.`}
        </Callout>
      )}
      <WhatItIs extension={extension} manifest={manifest} />
      {extension.review && <ItsCollisions review={extension.review} />}
      <WhatItAdds manifest={manifest} />
      <WhatItMayTouch manifest={manifest} />
      <WhatItShips manifest={manifest} />
      <WhatItDoesToThePrompts manifest={manifest} plugin={plugin} />
      <ItsPlugin plugin={plugin} />
      <AsSent manifest={extension.manifest} />
    </div>
  )
}
