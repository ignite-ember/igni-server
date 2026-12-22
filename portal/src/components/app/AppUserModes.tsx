import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AppUserModeLimit, OrgApp } from '../../types'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'

const LIMITS: { value: AppUserModeLimit; label: string }[] = [
  { value: 'default', label: 'Ask and Strict' },
  { value: 'acceptEdits', label: 'Ask, Strict and Accept edits' },
  { value: 'bypassPermissions', label: 'Ask, Strict, Accept edits and Auto' },
]

const HINTS: Record<AppUserModeLimit, string> = {
  default: 'Every call that needs approval asks the person, or is refused in Strict. Auto stays off.',
  acceptEdits: 'File edits may run without asking; everything else still asks. Auto stays off.',
  bypassPermissions:
    'A person may switch to Auto: no approvals at all. The safety check, deny rules, secrets and the network policy still hold.',
}

/** Which permission modes the people using the app may switch their chat to. Saves as it changes. */
export function AppUserModes({ app, onFeedback }: { app: OrgApp; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const save = useMutation({
    mutationFn: (user_mode_limit: AppUserModeLimit) =>
      client.patch<OrgApp>(`/portal/apps/${app.app_id}`, { user_mode_limit }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const limit = app.user_mode_limit ?? 'default'
  const hint = `${HINTS[limit]} Plan is always open.`
  return (
    <SettingRow
      label="Modes its users may pick"
      hint={app.group_id ? hint : `${hint} Takes effect while the app is in a group.`}
      saved={saved}
      control={
        <Select
          aria-label="Modes its users may pick"
          value={limit}
          onChange={(e) => save.mutate(e.target.value as AppUserModeLimit)}
          disabled={save.isPending}
        >
          {LIMITS.map((l) => (
            <option key={l.value} value={l.value}>
              {l.label}
            </option>
          ))}
        </Select>
      }
    />
  )
}
