/**
 * A profile's settings on its own page: size and behaviour on the left;
 * packages, the setup script, privileged changes and the last build on
 * the right — one column on a narrow window. Save says what is wrong
 * instead of being greyed out.
 */

import { EgressHostsEditor } from './EgressHostsEditor'
import { hostsOf, listProblem, rowsOf, type EgressRow } from './egressHosts'
import { useRef, useState } from 'react'

import type { VmProfile, VmProfileSettings } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { Textarea, TextInput } from '../../ui/inputs'
import { BuildApproval } from './BuildApproval'
import { LastBuildSection, type RebuildAction } from './LastBuildSection'
import { awaitingOf } from './privilegedAreas'
import { gbText, mibOf } from './units'
import { PROFILE_SETTINGS_TABS, type ProfileSettingsTab } from './settingsTabs'

/** Two columns from this width up; one below it. */

/** One package per line or separated by spaces — how people paste a list. */
function packageList(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean)
}

/** The warning a privileged path carries wherever it is shown. */
export const PRIVILEGED_WARNING = "Lets this profile's layer change how every program, shell or trust setting works in every cloud workspace using it."

export interface ProfileFormProps {
  initial: VmProfileSettings
  /** The stored profile when editing one; its last build and approval show beside the settings. */
  profile?: VmProfile
  saving: boolean
  error: string | null
  /** The server's longest `erase_after_idle_days`; null: none. */
  maxIdleDays: number | null
  /** The server's longest pause in memory, in seconds; null: not known. */
  maxPauseS?: number | null
  /** Only a super admin adds privileged paths or approves a refused build's; anybody may remove one. */
  isSuperAdmin?: boolean
  onSave: (settings: VmProfileSettings) => void
  onCancel: () => void
  /** Adds exactly *paths* to the stored profile; resolves with it as saved. */
  onApprove?: (paths: string[]) => Promise<VmProfile>
  approving?: boolean
  approveError?: string | null
  /** Builds the stored profile's failed layer again; absent where nobody may. */
  rebuild?: Omit<RebuildAction, 'askedAt'>
  /** The settings tab shown; the others stay mounted, so their edits survive a switch. */
  tab?: ProfileSettingsTab
  /** The whole form out of sight (another tab is showing), its edits kept. */
  hidden?: boolean
  /** Shows a tab: the first one holding a problem when Save finds one, or Packages for the build log. */
  onShowTab?: (tab: ProfileSettingsTab) => void
}

/** Which tab each field with a problem is on. */
const TAB_OF_PROBLEM: Record<string, ProfileSettingsTab> = {
  name: 'general',
  normal: 'general',
  memory: 'general',
  expected: 'general',
  pause: 'behaviour',
  egress: 'behaviour',
}

export function ProfileForm({
  initial,
  profile,
  saving,
  error,
  maxIdleDays,
  maxPauseS = null,
  isSuperAdmin = false,
  onSave,
  onCancel,
  onApprove,
  approving = false,
  rebuild,
  approveError = null,
  tab = 'general',
  hidden = false,
  onShowTab,
}: ProfileFormProps) {
  const logRef = useRef<HTMLDetailsElement | null>(null)
  const [name, setName] = useState(initial.name)
  const [memory, setMemory] = useState(gbText(initial.memory_mib))
  const [normal, setNormal] = useState(gbText(initial.normal_memory_mib))
  const [vcpus, setVcpus] = useState(String(initial.vcpus))
  const [never, setNever] = useState(initial.idle_before_pause_s === null)
  const [idle, setIdle] = useState(String(initial.idle_before_pause_s ?? 600))
  const [expected, setExpected] = useState(initial.expected_memory_mib === null ? '' : gbText(initial.expected_memory_mib))
  const [apt, setApt] = useState(initial.packages.apt.join('\n'))
  const [pip, setPip] = useState(initial.packages.pip.join('\n'))
  const [npm, setNpm] = useState(initial.packages.npm.join('\n'))
  const [script, setScript] = useState(initial.setup_script ?? '')
  const [eraseDays, setEraseDays] = useState(initial.erase_after_idle_days == null ? '' : String(initial.erase_after_idle_days))
  const [internet, setInternet] = useState(initial.internet === true)
  const [egress, setEgress] = useState<EgressRow[]>(rowsOf(initial.egress_hosts))
  const [docker, setDocker] = useState(initial.docker === true)
  const [terminal, setTerminal] = useState(initial.terminal === true)
  const [files, setFiles] = useState(initial.files !== false)
  const [pause, setPause] = useState(initial.pause_max_s == null ? '' : String(initial.pause_max_s))
  const [privileged, setPrivileged] = useState<string[]>(initial.privileged_paths ?? [])
  const [adding, setAdding] = useState('')
  // Empty on a new profile: the server's standard size. An existing one
  // shows and sends back what it has, so saving never resets a disk set
  // through the API.
  const [volume, setVolume] = useState(initial.volume_gib == null ? '' : String(initial.volume_gib))
  const [volumeMax, setVolumeMax] = useState(initial.volume_max_gib == null ? '' : String(initial.volume_max_gib))
  const [problems, setProblems] = useState<Record<string, string>>({})
  const waiting = profile ? awaitingOf(profile) : []

  function submit() {
    const found: Record<string, string> = {}
    if (!name.trim()) found.name = 'Give it a name, such as Standard or Data science.'
    const normalMib = mibOf(normal)
    const memoryMib = mibOf(memory)
    if (normalMib === null) found.normal = 'Enter a size in GB, such as 1 or 0.5.'
    if (memoryMib === null) found.memory = 'Enter a size in GB, such as 4.'
    if (expected.trim() && mibOf(expected) === null) found.expected = 'Enter a size in GB, or leave it empty.'
    if (pause.trim() && !(Number.isInteger(Number(pause)) && Number(pause) >= 0)) found.pause = 'Enter whole seconds, 0 or more, or leave it empty.'
    else if (pause.trim() && maxPauseS !== null && Number(pause) > maxPauseS) found.pause = `This server allows at most ${maxPauseS} seconds.`
    const egressProblem = listProblem(egress)
    if (egressProblem) found.egress = egressProblem
    setProblems(found)
    const first = PROFILE_SETTINGS_TABS.find((t) => Object.keys(found).some((key) => TAB_OF_PROBLEM[key] === t))
    if (first) onShowTab?.(first)
    if (Object.keys(found).length > 0 || normalMib === null || memoryMib === null) return
    onSave({
      name: name.trim(),
      memory_mib: memoryMib,
      normal_memory_mib: normalMib,
      vcpus: Number(vcpus),
      idle_before_pause_s: never ? null : Number(idle),
      expected_memory_mib: expected.trim() ? mibOf(expected) : null,
      packages: { apt: packageList(apt), pip: packageList(pip), npm: packageList(npm) },
      setup_script: script.trim() ? script : null,
      erase_after_idle_days: eraseDays.trim() ? Number(eraseDays) : null,
      internet,
      egress_hosts: hostsOf(egress),
      docker,
      terminal,
      files,
      pause_max_s: pause.trim() ? Number(pause) : null,
      privileged_paths: privileged,
      ...(volume.trim() && { volume_gib: Number(volume) }),
      ...(volumeMax.trim() && { volume_max_gib: Number(volumeMax) }),
    })
  }

  const showLog = () => {
    onShowTab?.('packages')
    // After the Packages tab is shown, or the log is not on screen to scroll to.
    requestAnimationFrame(() => {
      const log = logRef.current
      if (!log) return
      log.open = true
      log.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    })
  }

  const approve = (paths: string[]) => {
    if (!onApprove) return
    onApprove(paths).then(
      (saved) => setPrivileged(saved.privileged_paths ?? []),
      () => undefined,
    )
  }

  return (
    <form
      className="profile-layout"
      aria-label="Profile settings"
      hidden={hidden}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {error && (
        <div className="profile-layout-full">
          <Banner title="Not saved">{error}</Banner>
        </div>
      )}

      <div className="profile-tab" role="tabpanel" aria-label="General" hidden={tab !== 'general'}>
        <DetailSection title="Size">
          <Field label="Name" error={problems.name}>
            <TextInput value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="form-row">
            <Field label="Memory (GB)" error={problems.normal}>
              <TextInput type="number" min={0.125} step={0.25} value={normal} onChange={(e) => setNormal(e.target.value)} />
            </Field>
            <Field label="Grows to (GB)" hint="While it needs more, when the server has room." error={problems.memory}>
              <TextInput type="number" min={0.125} step={0.25} value={memory} onChange={(e) => setMemory(e.target.value)} />
            </Field>
            <Field label="CPUs">
              <TextInput type="number" min={1} value={vcpus} onChange={(e) => setVcpus(e.target.value)} />
            </Field>
          </div>
          <Field label="Expected memory (GB)" hint="What a workspace is expected to use, for placing it. Empty: the server's own estimate." error={problems.expected}>
            <TextInput type="number" min={0.125} step={0.25} value={expected} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          <div className="form-row">
            <Field label="Disk (GB)" hint="The disk a new workspace of this profile gets.">
              <TextInput type="number" min={1} value={volume} placeholder="Standard" onChange={(e) => setVolume(e.target.value)} />
            </Field>
            <Field label="Largest disk (GB)" hint="How far an admin may grow one workspace's disk. Empty: the server's standard.">
              <TextInput type="number" min={1} value={volumeMax} placeholder="Standard" onChange={(e) => setVolumeMax(e.target.value)} />
            </Field>
          </div>
        </DetailSection>
      </div>

      <div className="profile-tab" role="tabpanel" aria-label="Behaviour" hidden={tab !== 'behaviour'}>
        <DetailSection title="Behaviour">
          <div className="form-row">
            <Field label="Sleep after (seconds idle)">
              <TextInput type="number" min={0} value={idle} disabled={never} onChange={(e) => setIdle(e.target.value)} />
            </Field>
            <label className="ui-check" style={{ alignSelf: 'end' }}>
              <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
              <span>Never sleep</span>
            </label>
          </div>
          <Field
            label="Keep a paused workspace in memory for up to (seconds)"
            hint={
              <>
                Then put it to disk. A paused workspace resumes instantly and counts as asleep; one on disk wakes a little slower and frees
                its memory. 0: straight to disk. Empty: 300 seconds.
                {maxPauseS !== null && ` This server allows at most ${maxPauseS} seconds.`}
              </>
            }
            error={problems.pause}
          >
            <TextInput type="number" min={0} max={maxPauseS ?? 86400} value={pause} placeholder="300" onChange={(e) => setPause(e.target.value)} />
          </Field>
          <Field
            label="Delete an app's workspace after this many days unused"
            hint={
              <>
                Apps only. If an app&apos;s workspace has not been woken for this many days, its memory, snapshots, disk and keys
                are deleted; the app stays and its next wake starts fresh. A person&apos;s workspace is never deleted this way
                while they are a member. A legal hold on the app stops it. Empty: never.
                {maxIdleDays !== null && ` This server requires at most ${maxIdleDays} days.`}
              </>
            }
          >
            <TextInput type="number" min={1} max={maxIdleDays ?? 3650} value={eraseDays} placeholder="Never" onChange={(e) => setEraseDays(e.target.value)} />
          </Field>
          <label className="ui-check">
            <input type="checkbox" checked={internet} onChange={(e) => setInternet(e.target.checked)} />
            <span>Internet access</span>
          </label>
          <p className="help-line">
            Workspaces with this profile may reach the internet, so code they run may send data out. Off, they reach only what
            the server allows (such as your package mirror). A server that is air-gapped keeps them internal anyway. Applies
            the next time a workspace starts or wakes.
          </p>
          {internet && (
            <Callout tone="attention">
              <strong>This profile grants internet access.</strong> Every group and app given it gets a workspace that can reach
              {hostsOf(egress).length > 0 ? ' the hosts listed below.' : ' the internet.'}
            </Callout>
          )}
          {internet && <EgressHostsEditor rows={egress} onChange={setEgress} />}
          {problems.egress && (
            <p className="ui-error" role="alert">
              {problems.egress}
            </p>
          )}
          <label className="ui-check docker-grant">
            <input type="checkbox" checked={docker} onChange={(e) => setDocker(e.target.checked)} />
            <span>Docker in app workspaces</span>
          </label>
          <p className="help-line">
            Lets the workspaces of apps and their users given this profile run Docker containers. A person&apos;s own workspace
            always can. Applies the next time a workspace starts or wakes.
          </p>
          {docker && (
            <Callout tone="attention">
              <strong>Docker gives commands in the workspace root access to it, igni included.</strong> Turn it on only for apps
              whose users you trust with that.
            </Callout>
          )}
          <label className="ui-check docker-grant">
            <input type="checkbox" checked={terminal} onChange={(e) => setTerminal(e.target.checked)} />
            <span>Terminal</span>
          </label>
          <p className="help-line">
            People can open a terminal in workspaces with this profile; an app&apos;s users can only when the profile is assigned
            to the app itself.
          </p>
          <label className="ui-check docker-grant">
            <input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
            <span>Files</span>
          </label>
          <p className="help-line">
            People can browse and open the workspace&apos;s files. With it off they still see file names when they mention a file with
            @, and the agent works with files either way.
          </p>
        </DetailSection>
      </div>

      <div className="profile-tab" role="tabpanel" aria-label="Packages" hidden={tab !== 'packages'}>
        <DetailSection title="Packages" description="Built into the profile's read-only layer, one per line or separated by spaces.">
          <div className="form-row">
            <Field label="apt packages">
              <Textarea mono value={apt} onChange={(e) => setApt(e.target.value)} rows={3} />
            </Field>
            <Field label="pip packages">
              <Textarea mono value={pip} onChange={(e) => setPip(e.target.value)} rows={3} />
            </Field>
            <Field label="npm packages">
              <Textarea mono value={npm} onChange={(e) => setNpm(e.target.value)} rows={3} />
            </Field>
          </div>
          <Field label="Setup script" hint="Runs with admin (root) rights when the profile is built, after the packages.">
            <Textarea mono value={script} onChange={(e) => setScript(e.target.value)} rows={4} />
          </Field>
        </DetailSection>

        {profile && (
          <LastBuildSection
            build={profile.last_build}
            packagesVersion={profile.packages_version}
            logRef={logRef}
            rebuild={rebuild && { ...rebuild, askedAt: profile.layer_rebuild_at }}
          />
        )}
      </div>

      <div className="profile-tab" role="tabpanel" aria-label="Privileged changes" hidden={tab !== 'privileged'}>
        <DetailSection title="Privileged changes">
          {profile?.last_build && waiting.length > 0 && (
            <BuildApproval
              build={profile.last_build}
              waiting={waiting}
              isSuperAdmin={isSuperAdmin}
              approving={approving}
              error={approveError}
              onApprove={approve}
              onShowLog={showLog}
            />
          )}
          <Callout tone="attention">
            <strong>{PRIVILEGED_WARNING}</strong> The layer may change only the system paths listed here, such as trusted certificates
            or login-shell files. {isSuperAdmin ? 'Only a super admin can add one.' : 'Only a super admin can add one; you can remove one.'}
          </Callout>
          {privileged.length === 0 ? (
            <p className="help-line">None: the layer may not change any of them.</p>
          ) : (
            <ul className="privileged-paths" aria-label="Privileged paths">
              {privileged.map((path) => (
                <li key={path}>
                  <code>{path}</code>
                  <Button variant="icon" size="sm" label={`Remove ${path}`} icon={<Icon name="trash" />} onClick={() => setPrivileged(privileged.filter((p) => p !== path))} />
                </li>
              ))}
            </ul>
          )}
          {isSuperAdmin && (
            <div className="privileged-add">
              <Field label="Add a privileged path" hint="An absolute path, or a directory ending in /, such as /etc/ssl/certs/ or /etc/profile.d/.">
                <TextInput mono value={adding} onChange={(e) => setAdding(e.target.value)} />
              </Field>
              <Button
                disabled={!adding.trim()}
                onClick={() => {
                  const path = adding.trim()
                  if (!privileged.includes(path)) setPrivileged([...privileged, path].sort())
                  setAdding('')
                }}
              >
                Add path
              </Button>
            </div>
          )}
          <p className="help-line">
            If the server refuses to build this profile&apos;s layer because it changes such a path, the refusal shows here with the
            paths and their packages, for a super admin to approve.
          </p>
        </DetailSection>
      </div>

      <div className="form-actions profile-layout-full">
        <Button onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" busy={saving}>
          Save profile
        </Button>
      </div>
    </form>
  )
}
