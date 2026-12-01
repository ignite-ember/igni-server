/**
 * Server limits: the ceilings every organisation works within. Each
 * setting saves on its own with an inline "Saved"; profiles over a new
 * ceiling are served clamped to it.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { RunCapsSection } from '../components/limits/RunCapsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { PlatformVmCaps, UserMe } from '../types'
import { DetailSection } from '../ui/DetailSection'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { useSavedFlash } from '../ui/useSavedFlash'

type Change = Partial<PlatformVmCaps>

/** A number setting that commits when the field is left; empty commits null when `optional`. */
function CapRow({
  label,
  hint,
  initial,
  min,
  step,
  optional = false,
  emptyLabel = 'None',
  extra,
  disabled,
  onCommit,
}: {
  label: string
  hint: ReactNode
  initial: number | null
  min: number
  step?: number
  optional?: boolean
  emptyLabel?: string
  extra?: ReactNode
  disabled?: boolean
  onCommit: (value: number | null) => Promise<void>
}) {
  const start = initial === null ? '' : String(initial)
  const [value, setValue] = useState(start)
  const [committed, setCommitted] = useState(start)
  const [error, setError] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  const commit = async () => {
    if (value === committed) return
    if (value.trim() === '' && !optional) return setError('This one needs a value.')
    const next = value.trim() === '' ? null : Number(value)
    if (next !== null && (Number.isNaN(next) || next < min)) return setError(`At least ${min}.`)
    setError(null)
    try {
      await onCommit(next)
      setCommitted(value)
      flash()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <SettingRow
      label={label}
      hint={hint}
      saved={saved}
      error={error}
      control={
        <>
          {extra}
          <TextInput
            type="number"
            aria-label={label}
            min={min}
            step={step}
            value={value}
            disabled={disabled}
            placeholder={optional ? emptyLabel : undefined}
            style={{ width: 120 }}
            onChange={(e) => setValue(e.target.value)}
            onBlur={() => void commit()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commit()
            }}
          />
        </>
      }
    />
  )
}

function WorkspaceLimits({ caps }: { caps: PlatformVmCaps }) {
  const queryClient = useQueryClient()
  const [current, setCurrent] = useState(caps)
  const [neverSleep, setNeverSleep] = useState(caps.max_idle_before_pause_s === null)
  const [sleepSaved, flashSleep] = useSavedFlash()
  const save = useMutation({
    mutationFn: (next: PlatformVmCaps) =>
      client.put('/portal/vm-caps', {
        max_memory_mib: next.max_memory_mib,
        max_vcpus: next.max_vcpus,
        max_idle_before_pause_s: next.max_idle_before_pause_s,
        ...(next.max_volume_gib != null && { max_volume_gib: next.max_volume_gib }),
        max_erase_after_idle_days: next.max_erase_after_idle_days ?? null,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['vm-caps'] }),
  })
  const apply = async (change: Change) => {
    const next = { ...current, ...change }
    try {
      await save.mutateAsync(next)
    } catch (error) {
      throw new Error(refusalOf(error), { cause: error })
    }
    setCurrent(next)
  }
  const gb = (mib: number) => Math.round((mib / 1024) * 10) / 10

  return (
    <>
      <DetailSection title="Cloud workspace size">
        <CapRow
          label="Most memory (GB)"
          hint="No profile can give a workspace more."
          initial={gb(caps.max_memory_mib)}
          min={0.125}
          step={0.5}
          onCommit={(v) => apply({ max_memory_mib: Math.round((v ?? 0) * 1024) })}
        />
        <CapRow label="Most CPUs" hint="Per workspace." initial={caps.max_vcpus} min={1} onCommit={(v) => apply({ max_vcpus: v ?? 1 })} />
        <CapRow
          label="Largest disk (GB)"
          hint="How far a workspace's storage may grow."
          initial={caps.max_volume_gib ?? null}
          min={1}
          optional
          emptyLabel="As now"
          onCommit={(v) => apply({ max_volume_gib: v ?? undefined })}
        />
        <CapRow
          key={neverSleep ? 'never' : 'sleeps'}
          label="Longest idle before sleep (minutes)"
          hint={neverSleep ? 'Profiles may keep a workspace awake for ever.' : 'A sleeping workspace wakes when someone uses it.'}
          initial={caps.max_idle_before_pause_s === null ? null : Math.round(caps.max_idle_before_pause_s / 60)}
          min={0}
          optional
          disabled={neverSleep}
          emptyLabel="—"
          extra={
            <label className="ui-check small">
              <input
                type="checkbox"
                checked={neverSleep}
                onChange={async (e) => {
                  const on = e.target.checked
                  setNeverSleep(on)
                  await apply({ max_idle_before_pause_s: on ? null : current.max_idle_before_pause_s ?? 3600 }).then(flashSleep, () => setNeverSleep(!on))
                }}
              />
              Never sleep
            </label>
          }
          onCommit={(v) => apply({ max_idle_before_pause_s: v === null ? null : v * 60 })}
        />
        {sleepSaved && <span className="saved-tick">Saved</span>}
      </DetailSection>

      <DetailSection title="App cleanup">
        <CapRow
          label="Delete an app's workspace after (days unused)"
          hint="Leave empty to keep forever. People's workspaces are never deleted this way."
          initial={caps.max_erase_after_idle_days ?? null}
          min={1}
          optional
          emptyLabel="Keep forever"
          onCommit={(v) => apply({ max_erase_after_idle_days: v })}
        />
      </DetailSection>
    </>
  )
}

/** The Server limits tab of Models & limits. */
export function CloudLimitsPage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Server limits')
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const isSuperAdmin = me.data?.is_super_admin === true
  const caps = useQuery({
    queryKey: ['vm-caps'],
    queryFn: () => client.get<PlatformVmCaps>('/portal/vm-caps').then((r) => r.data),
    enabled: isSuperAdmin,
  })

  return (
    <PageShell title={frame?.title ?? 'Server limits'} tabs={frame?.tabs} subtitle="The ceilings every organisation on this server works within." serverScope>
      {me.data && !isSuperAdmin ? (
        <PageEmpty icon="lock" title="Super admins only" hint="These limits belong to the whole server." />
      ) : (
        <>
          {caps.data && <WorkspaceLimits key={caps.data.updated_at ?? 'defaults'} caps={caps.data} />}
          {isSuperAdmin && <RunCapsSection />}
        </>
      )}
    </PageShell>
  )
}
