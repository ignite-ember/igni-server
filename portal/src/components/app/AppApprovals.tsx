import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AppApprovalsMode, OrgApp } from '../../types'
import { Select } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useSavedFlash } from '../../ui/useSavedFlash'
import type { OnFeedback } from './feedback'

const MODES: { value: AppApprovalsMode; label: string }[] = [
  { value: 'ask', label: 'Ask a connected client' },
  { value: 'rules', label: "By the group's rules, without asking" },
  { value: 'sandbox', label: 'Approve every call in its workspace' },
]

const HINTS: Record<AppApprovalsMode, string> = {
  ask: 'Each tool call that needs approval waits until a client connected to the workspace approves it.',
  rules: "The group's rules decide: what they allow runs, everything else is refused at once. Nothing waits.",
  sandbox:
    'Every tool call runs: the workspace is the boundary. The safety check still stops a dangerous call and, with no client to approve it within 5 minutes, declines it. Deny rules, secrets and the network policy still hold.',
}

/** How the tool calls in the app's workspaces, its spaces' included, are approved. Saves as it changes. */
export function AppApprovals({ app, onFeedback }: { app: OrgApp; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [saved, flash] = useSavedFlash()
  const save = useMutation({
    mutationFn: (approvals: AppApprovalsMode) => client.patch<OrgApp>(`/portal/apps/${app.app_id}`, { approvals }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      flash()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const mode = app.approvals ?? 'ask'
  return (
    <SettingRow
      label="Tool calls"
      hint={app.group_id ? HINTS[mode] : `${HINTS[mode]} Takes effect while the app is in a group.`}
      saved={saved}
      control={
        <Select
          aria-label="Tool calls"
          value={mode}
          onChange={(e) => save.mutate(e.target.value as AppApprovalsMode)}
          disabled={save.isPending}
        >
          {MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </Select>
      }
    />
  )
}
