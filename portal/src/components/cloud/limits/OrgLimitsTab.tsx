/**
 * Cloud workspaces › Limits: this organisation's own limits, never the
 * server's. The server's ceilings are shown read-only beside each one;
 * they are set under Server › Models & limits.
 *
 * How many may run at once: the organisation's own limit is an org admin's,
 * within the ceiling a super admin sets, with the rest of the super admin's
 * values (priority, the longest wait) read as sentences by an org admin.
 *
 * Spaces are an org admin's to set, each at most the server's cap. The
 * monthly awake time has a ceiling only a super admin sets (or the server's
 * default), and an allowance of the organisation's own its admins set under it.
 */

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../../api/client'
import { refusalOf } from '../../../api/refusal'
import { useDocumentTitle } from '../../../hooks/useDocumentTitle'
import type { OrgSpaceQuota, OrgVmQuota } from '../../../types'
import { DetailSection } from '../../../ui/DetailSection'
import { PageShell, type PageFrame } from '../../../ui/PageShell'
import { SettingRow } from '../../../ui/SettingRow'
import { StatusChip } from '../../../ui/StatusChip'
import { countOf } from '../../../utils/plural'
import { OrgRunningAtOnce } from '../../capacity/OrgRunningAtOnce'
import { CapRow } from '../../limits/CapRow'

const HOUR = 3600

/** "The server allows at most 5." or that it sets none. */
function serverAllows(cap: number | null): string {
  return cap === null ? 'The server sets no maximum.' : `The server allows at most ${cap}.`
}

function hoursOf(seconds: number | null): string {
  return seconds === null ? 'Unlimited' : countOf(Math.round(seconds / HOUR), 'hour')
}

function AwakeTime({ orgId, isSuperAdmin }: { orgId: string; isSuperAdmin: boolean }) {
  const queryClient = useQueryClient()
  const quota = useQuery({
    queryKey: ['vm-quota', orgId],
    queryFn: () => client.get<OrgVmQuota>(`/portal/orgs/${orgId}/vm-quota`).then((r) => r.data),
  })
  const saveCeiling = useMutation({
    mutationFn: (seconds: number | null) =>
      client.put<OrgVmQuota>(`/portal/orgs/${orgId}/vm-quota`, { awake_vm_seconds_per_month: seconds }).then((r) => r.data),
    onSuccess: (data) => queryClient.setQueryData(['vm-quota', orgId], data),
  })
  const saveOwn = useMutation({
    mutationFn: (seconds: number | null) =>
      client.put<OrgVmQuota>(`/portal/orgs/${orgId}/vm-quota/own`, { own_awake_vm_seconds_per_month: seconds }).then((r) => r.data),
    onSuccess: (data) => queryClient.setQueryData(['vm-quota', orgId], data),
  })
  if (!quota.data) return null
  const ceiling = quota.data.awake_vm_seconds_per_month
  const serverDefault = quota.data.server_default_vm_seconds_per_month ?? null
  const most = ceiling ?? serverDefault
  const own = quota.data.own_awake_vm_seconds_per_month ?? null
  const effective = quota.data.effective_vm_seconds_per_month ?? most
  const commit = (save: typeof saveOwn) => async (hours: number | null) => {
    try {
      await save.mutateAsync(hours === null ? null : hours * HOUR)
    } catch (error) {
      throw new Error(refusalOf(error), { cause: error })
    }
  }
  const ceilingHint = ceiling === null ? `The server's default applies: ${hoursOf(serverDefault).toLowerCase()}.` : 'Set by a super admin for this organisation.'

  return (
    <DetailSection
      title="Awake time"
      description="How long this organisation's cloud workspaces may be awake in a calendar month, all together. Awake means running: a paused or sleeping workspace is not counted. When it is used up, new workspaces do not wake until next month; ones already awake finish."
      footer={
        <span className="help-line">
          {quota.data.exhausted ? (
            <StatusChip status="broken">Used up this month</StatusChip>
          ) : (
            <StatusChip status="ok">Within the allowance</StatusChip>
          )}{' '}
          In effect: <strong data-testid="awake-effective">{hoursOf(effective)}</strong> a month.
        </span>
      }
    >
      {isSuperAdmin ? (
        <CapRow
          label="Most awake hours per month"
          hint={`The ceiling for this organisation; empty uses the server's default (${hoursOf(serverDefault).toLowerCase()}).`}
          initial={ceiling === null ? null : Math.round(ceiling / HOUR)}
          min={0}
          optional
          emptyLabel="Server's default"
          onCommit={commit(saveCeiling)}
        />
      ) : (
        <SettingRow
          label="Most awake hours per month"
          hint={ceilingHint}
          control={<strong data-testid="awake-allowance">{hoursOf(most)}</strong>}
        />
      )}
      <CapRow
        label="This organisation's awake hours per month"
        hint="Your own allowance, up to the most this organisation may use. Empty uses all of it."
        initial={own === null ? null : Math.round(own / HOUR)}
        min={0}
        max={most === null ? null : Math.floor(most / HOUR)}
        optional
        emptyLabel="All of it"
        aboveMessage={most === null ? undefined : `At most ${Math.floor(most / HOUR)}: the most this organisation may use.`}
        onCommit={commit(saveOwn)}
      />
    </DetailSection>
  )
}

function Spaces({ orgId }: { orgId: string }) {
  const queryClient = useQueryClient()
  const quota = useQuery({
    queryKey: ['space-quota', orgId],
    queryFn: () => client.get<OrgSpaceQuota>(`/portal/orgs/${orgId}/space-quota`).then((r) => r.data),
  })
  const save = useMutation({
    mutationFn: (next: { max_spaces_per_app: number | null; max_spaces: number | null }) =>
      client.put<OrgSpaceQuota>(`/portal/orgs/${orgId}/space-quota`, next).then((r) => r.data),
    onSuccess: (data) => queryClient.setQueryData(['space-quota', orgId], data),
  })
  if (!quota.data) return null
  const { caps } = quota.data
  const apply = async (change: Partial<{ max_spaces_per_app: number | null; max_spaces: number | null }>) => {
    // The latest saved values, so saving one row never puts back the other's old value.
    const latest = queryClient.getQueryData<OrgSpaceQuota>(['space-quota', orgId]) ?? quota.data
    try {
      await save.mutateAsync({ max_spaces_per_app: latest.max_spaces_per_app, max_spaces: latest.max_spaces, ...change })
    } catch (error) {
      throw new Error(refusalOf(error), { cause: error })
    }
  }

  return (
    <DetailSection
      title="App spaces"
      description="How many spaces this organisation's apps may open. Empty leaves the server's limit."
      footer={<span className="help-line">In use now: {countOf(quota.data.spaces, 'space')}.</span>}
    >
      <CapRow
        label="Most spaces per app"
        hint={serverAllows(caps.max_spaces_per_app)}
        initial={quota.data.max_spaces_per_app}
        min={0}
        max={caps.max_spaces_per_app}
        optional
        emptyLabel="Server's limit"
        onCommit={(v) => apply({ max_spaces_per_app: v })}
      />
      <CapRow
        label="Most spaces in this organisation"
        hint={serverAllows(caps.max_spaces_per_org)}
        initial={quota.data.max_spaces}
        min={0}
        max={caps.max_spaces_per_org}
        optional
        emptyLabel="Server's limit"
        onCommit={(v) => apply({ max_spaces: v })}
      />
    </DetailSection>
  )
}

/** The Limits tab of Cloud workspaces, for an org admin or a super admin. */
export function OrgLimitsTab({ frame, orgId, isSuperAdmin }: { frame: PageFrame; orgId: string; isSuperAdmin: boolean }) {
  useDocumentTitle(frame.title)
  return (
    <PageShell title={frame.title} tabs={frame.tabs} subtitle="This organisation's own limits, within what the server allows.">
      {orgId && <OrgRunningAtOnce orgId={orgId} isSuperAdmin={isSuperAdmin} />}
      {orgId && <Spaces orgId={orgId} />}
      {orgId && <AwakeTime orgId={orgId} isSuperAdmin={isSuperAdmin} />}
    </PageShell>
  )
}
