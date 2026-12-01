import { useState } from 'react'

import type { VmProfileSettings } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { Textarea, TextInput } from '../../ui/inputs'
import { gbText, mibOf } from './units'

/** One package per line or separated by spaces — how people paste a list. */
function packageList(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((p) => p.trim())
    .filter(Boolean)
}

/**
 * A profile's settings in a dialog: size in GB, sleeping, disk, app cleanup,
 * internet, packages and the setup script. Save says what is wrong instead
 * of being greyed out.
 */
export function ProfileDialog({
  title,
  initial,
  saving,
  error,
  maxIdleDays,
  onSave,
  onClose,
}: {
  title: string
  initial: VmProfileSettings
  saving: boolean
  error: string | null
  /** The server's longest `erase_after_idle_days`; null: none. */
  maxIdleDays: number | null
  onSave: (settings: VmProfileSettings) => void
  onClose: () => void
}) {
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
  // Empty on a new profile: the server's standard size. An existing one
  // shows and sends back what it has, so saving never resets a disk set
  // through the API.
  const [volume, setVolume] = useState(initial.volume_gib == null ? '' : String(initial.volume_gib))
  const [volumeMax, setVolumeMax] = useState(initial.volume_max_gib == null ? '' : String(initial.volume_max_gib))
  const [problems, setProblems] = useState<Record<string, string>>({})

  function submit() {
    const found: Record<string, string> = {}
    if (!name.trim()) found.name = 'Give it a name, such as Standard or Data science.'
    const normalMib = mibOf(normal)
    const memoryMib = mibOf(memory)
    if (normalMib === null) found.normal = 'Enter a size in GB, such as 1 or 0.5.'
    if (memoryMib === null) found.memory = 'Enter a size in GB, such as 4.'
    if (expected.trim() && mibOf(expected) === null) found.expected = 'Enter a size in GB, or leave it empty.'
    setProblems(found)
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
      ...(volume.trim() && { volume_gib: Number(volume) }),
      ...(volumeMax.trim() && { volume_max_gib: Number(volumeMax) }),
    })
  }

  return (
    <Dialog
      title={title}
      onClose={onClose}
      busy={saving}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={saving}>
            Save profile
          </Button>
        </>
      }
    >
      {error && <Banner title="Not saved">{error}</Banner>}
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
      <div className="form-row">
        <Field label="Sleep after (seconds idle)">
          <TextInput type="number" min={0} value={idle} disabled={never} onChange={(e) => setIdle(e.target.value)} />
        </Field>
        <label className="ui-check" style={{ alignSelf: 'end' }}>
          <input type="checkbox" checked={never} onChange={(e) => setNever(e.target.checked)} />
          <span>Never sleep</span>
        </label>
      </div>
      <div className="form-row">
        <Field label="Disk (GB)" hint="The disk a new workspace of this profile gets.">
          <TextInput type="number" min={1} value={volume} placeholder="Standard" onChange={(e) => setVolume(e.target.value)} />
        </Field>
        <Field label="Largest disk (GB)" hint="How far an admin may grow one workspace's disk. Empty: the server's standard.">
          <TextInput type="number" min={1} value={volumeMax} placeholder="Standard" onChange={(e) => setVolumeMax(e.target.value)} />
        </Field>
      </div>
      <Field label="Expected memory (GB)" hint="What a workspace is expected to use, for placing it. Empty: the server's own estimate." error={problems.expected}>
        <TextInput type="number" min={0.125} step={0.25} value={expected} onChange={(e) => setExpected(e.target.value)} />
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
          the internet.
        </Callout>
      )}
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
    </Dialog>
  )
}
