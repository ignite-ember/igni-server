import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import type { VmProfileRequest } from '../types'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { TextInput } from '../ui/inputs'
import { StatusChip } from '../ui/StatusChip'
import { sizeLine, sleepLine } from './profiles/units'

const STATE = {
  pending: { status: 'attention', word: 'Waiting for you' },
  approved: { status: 'ok', word: 'Approved' },
  rejected: { status: 'off', word: 'Rejected' },
} as const

function subjectLabel(request: VmProfileRequest): string {
  return `${request.subject.kind === 'app' ? 'App' : 'Extension'} ${request.subject.name}`
}

/** The grants an admin must see before approving, as words: internet access, a terminal. */
function grantsOf(request: VmProfileRequest): string {
  const { internet, terminal } = request.requested
  return [internet && 'internet access', terminal && 'a terminal'].filter(Boolean).join(' and ')
}

/** Exactly what would run with admin rights, and the size asked for. */
function WhatWouldRun({ request }: { request: VmProfileRequest }) {
  const r = request.requested
  const managers = (['apt', 'pip', 'npm'] as const).filter((m) => r.packages[m].length > 0)
  return (
    <dl className="facts">
      <dt>Size</dt>
      <dd>
        {sizeLine(r)} · {sleepLine(r.idle_before_pause_s)}
      </dd>
      <dt>Internet</dt>
      <dd>{r.internet ? 'Asks for it: its workspace could reach the internet, not only what the server allows.' : 'No, internal only.'}</dd>
      <dt>Terminal</dt>
      <dd>
        {r.terminal
          ? request.subject.kind === 'app'
            ? 'Asks for it: its users could open a terminal in their workspace and run any command.'
            : 'Asks for it: people could open a terminal in a workspace with this profile and run any command.'
          : 'No.'}
      </dd>
      <dt>Packages</dt>
      <dd>
        {managers.length === 0
          ? 'None'
          : managers.map((m) => (
              <span key={m} style={{ display: 'block' }}>
                <strong>{m}:</strong> <span className="mono">{r.packages[m].join(', ')}</span>
              </span>
            ))}
      </dd>
      <dt>Setup script</dt>
      <dd>
        {r.setup_script ? (
          <>
            <span className="small faint">Runs with admin (root) rights when the workspace is built</span>
            <pre className="code-block" aria-label={`Setup script of ${subjectLabel(request)}`}>
              {r.setup_script}
            </pre>
          </>
        ) : (
          'None'
        )}
      </dd>
    </dl>
  )
}

function RequestCard({
  request,
  onApprove,
  onReject,
  busy,
}: {
  request: VmProfileRequest
  onApprove: () => void
  onReject: (reason: string | null) => void
  busy: boolean
}) {
  const [reason, setReason] = useState('')
  const label = subjectLabel(request)
  const state = STATE[request.state]
  const grants = grantsOf(request)
  return (
    <section className="detail-section" aria-label={`Request of ${label}`}>
      <div className="detail-section-head">
        <h3 className="card-name">{label}</h3>
        <span className="faint small">asked {formatRelative(request.requested_at)}</span>
      </div>
      <div className="chip-row">
        <StatusChip status={state.status}>{state.word}</StatusChip>
        {request.requested.internet && <Chip tone="attention">Internet</Chip>}
        {request.requested.terminal && <Chip tone="attention">Terminal</Chip>}
        {!request.within_caps && <Chip tone="danger">Over this server's limits</Chip>}
      </div>
      {!request.within_caps && <p className="card-problem">It asks for more than this server allows, so it cannot be approved.</p>}
      <WhatWouldRun request={request} />
      {request.state === 'rejected' && request.reason && <p className="help-line">Reason: {request.reason}</p>}
      {request.state !== 'approved' && (
        <div className="form-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
          <Button
            variant="primary"
            size="sm"
            onClick={onApprove}
            disabled={busy || !request.within_caps}
            aria-label={grants ? `Approve ${label}, with ${grants}` : `Approve ${label}`}
          >
            {grants ? `Approve, with ${grants.replace('internet access', 'internet')}` : 'Approve'}
          </Button>
          {request.state === 'pending' && (
            <>
              <TextInput
                aria-label={`Reason for rejecting ${label}`}
                placeholder="Reason (optional)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={500}
                style={{ width: 220 }}
              />
              <Button variant="danger" size="sm" onClick={() => onReject(reason.trim() || null)} disabled={busy} aria-label={`Reject ${label}`}>
                Reject
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  )
}

/**
 * What apps and extensions ask their workspaces to get. Nothing in a request
 * runs until an admin approves it, and approving asks first, saying what
 * runs with admin rights; it names the version read, so a request that
 * changed meanwhile is refused rather than approved unseen.
 */
export function VmProfileRequests({
  orgId,
  onDone,
  onFailed,
}: {
  orgId: string
  onDone: (message: string) => void
  onFailed: (error: unknown) => void
}) {
  const queryClient = useQueryClient()
  const [confirming, setConfirming] = useState<VmProfileRequest | null>(null)
  const requests = useQuery({
    queryKey: ['vm-profile-requests', orgId],
    queryFn: () => client.get<{ requests: VmProfileRequest[] }>(`/portal/orgs/${orgId}/vm-profile-requests`).then((r) => r.data.requests),
    enabled: !!orgId,
  })
  const settled = (message: string) => {
    void queryClient.invalidateQueries({ queryKey: ['vm-profile-requests', orgId] })
    void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
    onDone(message)
  }
  const failed = (error: unknown) => {
    void queryClient.invalidateQueries({ queryKey: ['vm-profile-requests', orgId] })
    onFailed(error)
  }
  const approve = useMutation({
    mutationFn: (request: VmProfileRequest) =>
      client.post(`/portal/orgs/${orgId}/vm-profile-requests/${request.id}/approve`, { version: request.version }),
    onSuccess: (_, request) => {
      setConfirming(null)
      settled(
        request.subject.kind === 'app'
          ? `Approved: ${request.subject.name} has its profile`
          : `Approved: give the new profile to the groups and apps that use ${request.subject.name}`,
      )
    },
    onError: (error) => {
      setConfirming(null)
      failed(error)
    },
  })
  const reject = useMutation({
    mutationFn: ({ request, reason }: { request: VmProfileRequest; reason: string | null }) =>
      client.post(`/portal/orgs/${orgId}/vm-profile-requests/${request.id}/reject`, { reason }),
    onSuccess: () => settled('Rejected; the workspace keeps the profile it has'),
    onError: failed,
  })
  const all = requests.data ?? []
  const open = all.filter((r) => r.state !== 'approved')
  const approved = all.filter((r) => r.state === 'approved')
  const busy = approve.isPending || reject.isPending

  return (
    <DetailSection
      title="Setup requests"
      count={open.filter((r) => r.state === 'pending').length || undefined}
      description="Apps and extensions ask for packages, a setup script that runs with admin rights, more memory or CPUs, internet access and a terminal. Nothing they ask for runs until you approve it."
    >
      {requests.isError && <p className="ui-error">{refusalOf(requests.error)}</p>}
      {requests.isSuccess && all.length === 0 && <p className="help-line">No app or extension has asked for anything.</p>}
      {open.map((request) => (
        <RequestCard
          key={request.id}
          request={request}
          busy={busy}
          onApprove={() => setConfirming(request)}
          onReject={(reason) => reject.mutate({ request, reason })}
        />
      ))}
      {approved.length > 0 && <p className="help-line">Approved: {approved.map((r) => subjectLabel(r)).join(', ')}.</p>}
      {confirming && (
        <ConfirmDialog
          title={grantsOf(confirming) ? `Give ${subjectLabel(confirming)} ${grantsOf(confirming)}?` : `Approve ${subjectLabel(confirming)}?`}
          confirmLabel="Approve"
          danger={grantsOf(confirming) !== ''}
          busy={approve.isPending}
          onConfirm={() => approve.mutate(confirming)}
          onCancel={() => setConfirming(null)}
          consequence={
            <p>
              {confirming.subject.kind === 'app'
                ? `${confirming.subject.name}'s cloud workspace gets this profile`
                : `A new profile is made for the groups and apps that use ${confirming.subject.name}`}
              {confirming.requested.setup_script ? ', and its setup script runs with admin (root) rights when the workspace is built' : ''}
              {confirming.requested.internet ? '. Code it runs may then reach the internet and send data out.' : '.'}
              {confirming.requested.terminal ? ' The people using it may open a terminal and run any command.' : ''}
            </p>
          }
        />
      )}
    </DetailSection>
  )
}
