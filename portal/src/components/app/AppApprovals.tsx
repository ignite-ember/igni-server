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
    'Every tool call runs: the workspace is the boundary. The safety check still stops a dangerous call, and deny rules, secrets and the network policy still hold.',
}

/** A wait, as the select holds it: seconds, or "forever" for null. */
const WAITS: { value: string; label: string }[] = [
  { value: '0', label: 'Decline it at once' },
  { value: '300', label: 'Wait 5 minutes for a client' },
  { value: '3600', label: 'Wait an hour for a client' },
  { value: 'forever', label: 'Wait for a client' },
]

function waitValue(seconds: number | null | undefined): string {
  return seconds === null ? 'forever' : String(seconds ?? 300)
}

/** How the tool calls in the app's workspaces are approved, and what the safety check does with nobody there. */
export function AppApprovals({ app, onFeedback }: { app: OrgApp; onFeedback: OnFeedback }) {
  const queryClient = useQueryClient()
  const [modeSaved, flashMode] = useSavedFlash()
  const [waitSaved, flashWait] = useSavedFlash()
  const save = useMutation({
    mutationFn: (body: { approvals?: AppApprovalsMode; approvals_guard_wait_seconds?: number | null }) =>
      client.patch<OrgApp>(`/portal/apps/${app.app_id}`, body),
    onSuccess: (_, body) => {
      void queryClient.invalidateQueries({ queryKey: ['app', app.app_id] })
      if ('approvals' in body) flashMode()
      else flashWait()
    },
    onError: (error) => onFeedback('critical', refusalOf(error)),
  })
  const mode = app.approvals ?? 'ask'
  const wait = waitValue(app.approvals_guard_wait_seconds)
  const inGroup = Boolean(app.group_id)
  const waits = WAITS.some((w) => w.value === wait) ? WAITS : [...WAITS, { value: wait, label: `Wait ${wait} seconds for a client` }]
  return (
    <>
      <SettingRow
        label="Tool calls"
        hint={inGroup ? HINTS[mode] : `${HINTS[mode]} Takes effect while the app is in a group.`}
        saved={modeSaved}
        control={
          <Select
            aria-label="Tool calls"
            value={mode}
            onChange={(e) => save.mutate({ approvals: e.target.value as AppApprovalsMode })}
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
      {mode === 'sandbox' && (
        <SettingRow
          label="When the safety check stops a call"
          hint="A call that looks dangerous is put to a connected client. With nobody there, it is declined after this wait and the agent goes on."
          saved={waitSaved}
          control={
            <Select
              aria-label="When the safety check stops a call"
              value={wait}
              onChange={(e) =>
                save.mutate({ approvals_guard_wait_seconds: e.target.value === 'forever' ? null : Number(e.target.value) })
              }
              disabled={save.isPending}
            >
              {waits.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </Select>
          }
        />
      )}
    </>
  )
}
