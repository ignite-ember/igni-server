import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AppUserMode, OrgApp } from '../../types'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'

/** Every mode an app may open for its users, in the order the server keeps them. */
const MODES: { value: AppUserMode; label: string; hint: string }[] = [
  { value: 'dontAsk', label: 'Strict', hint: 'What the rules allow runs; everything else is refused without asking.' },
  { value: 'plan', label: 'Plan', hint: 'The agent plans and reads, and changes nothing until the person approves the plan.' },
  { value: 'acceptEdits', label: 'Accept edits', hint: 'File edits run without asking; everything else still asks.' },
  {
    value: 'bypassPermissions',
    label: 'Auto',
    hint: 'No approvals at all; the safety check, deny rules, secrets and network policy still hold.',
  },
]

/** What an app from an older server, with no set, has: Strict and Plan. */
const DEFAULT: AppUserMode[] = ['dontAsk', 'plan']

/** One row: a mode, what it does, and its switch. */
function ModeRow({
  label,
  hint,
  on,
  saved = false,
  disabled,
  onFlip,
}: {
  label: string
  hint: string
  on: boolean
  saved?: boolean
  disabled?: boolean
  onFlip?: (next: boolean) => void
}) {
  return (
    <SettingRow
      label={label}
      hint={hint}
      control={
        <Switch
          checked={on}
          onChange={(next) => onFlip?.(next)}
          label={`Allow ${label}`}
          disabled={disabled}
          saved={saved}
        />
      }
    />
  )
}

/** Which permission modes the people using the app may switch their chat to: one switch each, Ask always on. */
export function AppUserModes({ app, onFeedback }: { app: OrgApp; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const current = app.user_modes ?? DEFAULT
  const [savedMode, setSavedMode] = useState<AppUserMode | null>(null)
  const [saved, flash] = useSavedFlash()
  const save = useMutation({
    mutationFn: ({ modes }: { mode: AppUserMode; modes: AppUserMode[] }) =>
      client.patch<OrgApp>(`/portal/apps/${app.app_id}`, { user_modes: modes }),
    onSuccess: (_, { mode }) => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      setSavedMode(mode)
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const flip = (mode: AppUserMode, next: boolean) => {
    const modes = MODES.map((m) => m.value).filter((m) => (m === mode ? next : current.includes(m)))
    save.mutate({ mode, modes })
  }
  return (
    <div role="group" aria-label="Modes its users may pick">
      <div className="setting-row-text setting-group-head">
        <span className="setting-row-label">Modes its users may pick</span>
        <span className="setting-row-hint">
          What the people using this app may switch their chat to. igni refuses any mode switched off here.
          {app.group_id ? '' : ' Takes effect while the app is in a group.'}
        </span>
      </div>
      <ModeRow label="Ask" hint="Always available: every call that needs approval asks the person." on disabled />
      {MODES.map((m) => (
        <ModeRow
          key={m.value}
          label={m.label}
          hint={m.hint}
          on={current.includes(m.value)}
          saved={saved && savedMode === m.value}
          disabled={save.isPending}
          onFlip={(next) => flip(m.value, next)}
        />
      ))}
    </div>
  )
}
