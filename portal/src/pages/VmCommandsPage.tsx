/**
 * Run commands with admin (root) rights in cloud workspaces, laid out like
 * the app's detail pages: one "Run a command" section and the history.
 *
 * A member runs one in their own workspace; an org admin in anyone's in
 * the organisation, now (waking it), or in a group's, a profile's or the
 * whole organisation's workspaces, which each run it at their next wake.
 * Running in someone else's workspace or in many asks first and names who
 * is affected. This page only ever acts within its own organisation, even
 * for a super admin: running across organisations is a Server page
 * (ServerCommandsPage). The history's commands and batch jobs are header
 * tabs, each a day-grouped feed whose rows open to the result.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { CommandEditor, CommandLimit } from '../components/commands/CommandEditor'
import { MAX_COMMAND, PREVIEW_LINES, RUN_KEY, previewOf } from '../components/commands/commandText'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { JobScopeKind, OrgAppList, OrgGroupList, TeamMemberList, UserMe, VmCommandRecord, VmJobRecord, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { formatExact, formatRelative } from '../ui/dates'
import { DetailSection } from '../ui/DetailSection'
import { Feed, type FeedItem } from '../ui/Feed'
import { Field } from '../ui/Field'
import { HeaderTabs } from '../ui/HeaderTabs'
import { Icon } from '../ui/Icon'
import { Select } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { StatusChip } from '../ui/StatusChip'
import { useToast } from '../ui/useToast'

/** The targets, all within this organisation: never another one. */
type Where = 'mine' | 'one' | 'some' | 'org'

const WHERE: readonly (readonly [Where, string])[] = [
  ['mine', 'My workspace'],
  ['one', 'One person or app'],
  ['some', 'A group or profile'],
  ['org', 'The whole organisation'],
]

const ACTING_AS: Record<string, string> = {
  producer: 'in their own workspace',
  org_admin: 'as org admin',
  super_admin: 'as super admin',
}

const SCOPE_WORD: Record<JobScopeKind, string> = {
  group: 'Group',
  profile: 'Profile',
  org: 'The whole organisation',
  // A super admin's run across organisations reaches this one too; its copy here is listed, and cancelled, here.
  platform: 'Every organisation, from the server',
}

/** A command in the history with its line breaks; a long one shows its first lines until opened. */
function CommandText({ command, full }: { command: string; full: boolean }) {
  return <span className="command-text">{previewOf(command, full).text}</span>
}

/** "Show all 7 lines" beside a long command's meta, and back. */
function ShowAll({ command, full, onToggle }: { command: string; full: boolean; onToggle: () => void }) {
  const { hidden } = previewOf(command, false)
  if (hidden === 0) return null
  return (
    <button type="button" className="link-button" aria-expanded={full} onClick={onToggle}>
      {full ? 'Show less' : `Show all ${hidden + PREVIEW_LINES} lines`}
    </button>
  )
}

/** How often the history is asked again while a command is on its way. */
const COMMAND_POLL_MS = 3000
/** How often the jobs are asked again while one has VMs still to answer. */
const JOB_POLL_MS = 10_000

/** A command not yet finished or cancelled. */
function inFlight(record: VmCommandRecord): boolean {
  return record.state === 'queued' || record.state === 'handed_out' || record.state === 'running'
}

/** An open job some VM has taken and not finished, or that no VM has taken yet. */
function jobInFlight(job: VmJobRecord): boolean {
  return job.cancelled_at === null && (job.handed_out === 0 || job.finished < job.handed_out)
}

/** What one batch job did in each workspace it reached: who, how it ended, and its output. Asked again while one is on its way. */
function JobRuns({ job, nameOf }: { job: VmJobRecord; nameOf: (ref: { kind: string; id: string }) => string }) {
  const runs = useQuery({
    queryKey: ['vm-commands', 'job', job.job_id],
    queryFn: () =>
      client.get<{ commands: VmCommandRecord[] }>('/vm/commands', { params: { job_id: job.job_id, org_id: job.org_id } }).then((r) => r.data.commands),
    refetchInterval: (q) => ((q.state.data ?? []).some(inFlight) ? COMMAND_POLL_MS : false),
  })
  if (runs.isError) return <Banner title="Could not read this job's runs">{refusalOf(runs.error)}</Banner>
  if (!runs.data) return <p className="help-line">Loading its runs…</p>
  if (runs.data.length === 0) return <p className="help-line">No workspace has taken it yet.</p>
  return (
    <ul className="job-runs" aria-label={`Runs of ${job.command}`}>
      {runs.data.map((r) => (
        <li key={r.command_id} className="form-stack">
          <div className="job-run-head">
            <strong>{nameOf(r.producer)}</strong>
            <Outcome record={r} />
          </div>
          {r.error && <p className="help-line">{r.error}</p>}
          {r.output ? (
            <pre className="code-block" aria-label={`Output in ${nameOf(r.producer)}`}>
              {r.output}
            </pre>
          ) : (
            r.state === 'finished' && <p className="help-line">No output.</p>
          )}
        </li>
      ))}
    </ul>
  )
}

/** A command's outcome as a chip: a dot and a word. */
function Outcome({ record }: { record: VmCommandRecord }) {
  if (record.state === 'finished') {
    if (record.exit_code === null) return <StatusChip status="broken">did not run</StatusChip>
    return <StatusChip status={record.exit_code === 0 ? 'ok' : 'broken'}>{`exit ${record.exit_code}`}</StatusChip>
  }
  if (record.state === 'cancelled') return <StatusChip status="off">cancelled</StatusChip>
  return <StatusChip status="attention">{record.state.replace('_', ' ')}</StatusChip>
}

/** The Commands tab of Cloud workspaces. */
export function VmCommandsPage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Run commands')
  const queryClient = useQueryClient()
  const toast = useToast()
  const [where, setWhere] = useState<Where>('mine')
  const [target, setTarget] = useState('')
  // `group:<id>` or `profile:<id>`.
  const [scope, setScope] = useState('')
  const [command, setCommand] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  // The page's own tab is in `?tab=`; this split of the history is local.
  const [history, setHistory] = useState<'commands' | 'jobs'>('commands')
  const [open, setOpen] = useState<string | null>(null)
  const [openJob, setOpenJob] = useState<string | null>(null)
  // Long commands in the history, opened to all their lines.
  const [shownInFull, setShownInFull] = useState<ReadonlySet<string>>(new Set())
  const toggleFull = (id: string) =>
    setShownInFull((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const isAdmin = me.data?.role === 'admin'
  const orgId = me.data?.org_id ?? ''
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
    enabled: isAdmin,
  })
  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => client.get<OrgAppList>('/portal/apps').then((r) => r.data),
    enabled: isAdmin,
  })
  const groups = useQuery({
    queryKey: ['groups-for-jobs'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
    enabled: isAdmin,
  })
  const profiles = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: isAdmin && !!orgId,
  })
  const log = useQuery({
    queryKey: ['vm-commands'],
    queryFn: () => client.get<{ commands: VmCommandRecord[] }>('/vm/commands').then((r) => r.data.commands),
    enabled: !!me.data,
    // Asked again while a command is on its way, so queued turns into running and then its outcome.
    refetchInterval: (q) => ((q.state.data ?? []).some(inFlight) ? COMMAND_POLL_MS : false),
  })
  const jobs = useQuery({
    queryKey: ['vm-jobs'],
    queryFn: () => client.get<{ jobs: VmJobRecord[] }>('/vm/jobs').then((r) => r.data.jobs),
    enabled: isAdmin,
    refetchInterval: (q) => ((q.state.data ?? []).some(jobInFlight) ? JOB_POLL_MS : false),
  })

  const settled = (title: string, body?: string) => {
    void queryClient.invalidateQueries({ queryKey: ['vm-commands'] })
    void queryClient.invalidateQueries({ queryKey: ['vm-jobs'] })
    setConfirming(false)
    setCommand('')
    toast({ title, body })
  }
  const run = useMutation({
    mutationFn: ({ kind, id }: { kind: string; id: string }) => client.post('/vm/commands', { producer: { kind, id }, command }),
    onSuccess: () => settled('Queued', 'The workspace is woken to run it.'),
    onError: () => setConfirming(false),
  })
  const many = where === 'some' || where === 'org'
  const [scopeKind, scopeId] = where === 'org' ? (['org', null] as const) : (scope.split(':') as [JobScopeKind, string])
  const queue = useMutation({
    mutationFn: () => client.post('/vm/jobs', { scope: { kind: scopeKind, id: scopeId }, command }),
    onSuccess: () => settled('Queued for many workspaces', 'Each runs it the next time it wakes.'),
    onError: () => setConfirming(false),
  })
  const cancelJob = useMutation({
    mutationFn: (jobId: string) => client.post(`/vm/jobs/${jobId}/cancel`),
    onSuccess: () => settled('Job cancelled', 'Workspaces already handed it finish it.'),
  })

  const people = (team.data?.members ?? []).filter((m) => m.status === 'active' && m.user_id !== me.data?.user_id)
  const nameOfPerson = (id: string) => {
    if (id === me.data?.user_id) return 'You'
    const m = team.data?.members.find((p) => p.user_id === id)
    return m?.full_name || m?.email || id
  }
  const nameOf = (ref: { kind: string; id: string }) =>
    ref.kind === 'app' ? `App ${apps.data?.apps.find((a) => a.app_id === ref.id)?.name ?? ref.id}` : nameOfPerson(ref.id)
  const groupChoices = groups.data?.groups ?? []
  const profileChoices = profiles.data?.profiles ?? []
  const scopeName = (scopeKind === 'group' ? groupChoices : profileChoices).find((c) => c.id === scopeId)?.name
  const targetName = (() => {
    const [kind, ...rest] = target.split(':')
    return target ? nameOf({ kind, id: rest.join(':') }) : ''
  })()
  const affected =
    where === 'one'
      ? `${targetName}'s cloud workspace`
      : scopeKind === 'group'
        ? `every workspace in the group ${scopeName}`
        : scopeKind === 'profile'
          ? `every workspace on the profile ${scopeName}`
          : 'every workspace in this organisation'

  function submit() {
    if (!command.trim()) return setProblem('Type the command to run.')
    if (command.length > MAX_COMMAND)
      return setProblem("This is longer than 16 KB, the most the server takes. Shorten it, or put it in a profile's setup script.")
    if (where === 'one' && !target) return setProblem('Choose whose workspace.')
    if (where === 'some' && !scope) return setProblem('Choose the group or profile.')
    setProblem(null)
    if (where === 'mine') run.mutate({ kind: 'person', id: me.data?.user_id ?? '' })
    else setConfirming(true)
  }

  function confirm() {
    if (where === 'one') {
      const [kind, ...rest] = target.split(':')
      run.mutate({ kind, id: rest.join(':') })
    } else queue.mutate()
  }

  const failure = run.isError ? run.error : queue.isError ? queue.error : cancelJob.isError ? cancelJob.error : null
  const commandItems: FeedItem[] = (log.data ?? []).map((r) => ({
    id: r.command_id,
    at: r.created_at,
    badge: <Icon name="terminal" size={14} />,
    title: <CommandText command={r.command} full={shownInFull.has(r.command_id)} />,
    body: (
      <>
        {nameOf(r.producer)}
        {"'s workspace · asked by "}
        {nameOfPerson(r.requested_by.id)} {ACTING_AS[r.requested_by.acting_as] ?? ''}
        {r.job_id ? ' · part of a batch job' : ''}
      </>
    ),
    meta: [
      <Outcome key="o" record={r} />,
      <span key="t" title={formatExact(r.created_at)}>
        {formatRelative(r.created_at)}
      </span>,
      <ShowAll key="all" command={r.command} full={shownInFull.has(r.command_id)} onToggle={() => toggleFull(r.command_id)} />,
    ],
    detail: (
      <div className="form-stack" style={{ marginTop: 'var(--space-4)' }}>
        <dl className="facts">
          <dt>Started</dt>
          <dd>{r.started_at ? formatExact(r.started_at) : '—'}</dd>
          <dt>Ended</dt>
          <dd>{r.finished_at ? formatExact(r.finished_at) : '—'}</dd>
          {r.error && (
            <>
              <dt>Error</dt>
              <dd>{r.error}</dd>
            </>
          )}
        </dl>
        {r.output ? <pre className="code-block" aria-label={`Output of ${r.command}`}>{r.output}</pre> : <p className="help-line">No output.</p>}
      </div>
    ),
  }))
  const jobItems: FeedItem[] = (jobs.data ?? []).map((j) => ({
    id: j.job_id,
    at: j.created_at,
    badge: <Icon name="stack" size={14} />,
    title: <CommandText command={j.command} full={shownInFull.has(j.job_id)} />,
    body: (
      <>
        {SCOPE_WORD[j.scope.kind]}
        {j.scope.id ? `: ${(j.scope.kind === 'group' ? groups.data?.groups : profiles.data?.profiles)?.find((x) => x.id === j.scope.id)?.name ?? j.scope.id}` : ''}
        {' · asked by '}
        {nameOfPerson(j.requested_by.id)}
      </>
    ),
    meta: [
      j.cancelled_at ? <StatusChip key="s" status="off">cancelled</StatusChip> : <StatusChip key="s" status="live">open</StatusChip>,
      `${j.handed_out} handed out · ${j.finished} finished`,
      <ShowAll key="all" command={j.command} full={shownInFull.has(j.job_id)} onToggle={() => toggleFull(j.job_id)} />,
      !j.cancelled_at && (
        <Button key="c" size="sm" variant="ghost" onClick={() => cancelJob.mutate(j.job_id)} aria-label={`Cancel ${j.command}`}>
          Cancel
        </Button>
      ),
    ].filter(Boolean) as React.ReactNode[],
    detail: <JobRuns job={j} nameOf={nameOf} />,
  }))

  return (
    <PageShell
      title={frame?.title ?? 'Run commands'}
      tabs={frame?.tabs}
      subtitle={
        isAdmin
          ? 'Run a fix or install on cloud workspaces with full admin (root) rights. To keep something installed, add it to a profile.'
          : 'Run a command on your own cloud workspace, with full admin (root) rights.'
      }
    >
      {failure && <Banner title="Not run">{refusalOf(failure)}</Banner>}

      <DetailSection title="Run a command">
        <form
          aria-label="Run a command"
          className="form-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          {isAdmin && (
            <div className="segmented" role="group" aria-label="Where">
              {WHERE.map(([value, label]) => (
                <button key={value} type="button" aria-pressed={where === value} onClick={() => setWhere(value)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {where === 'one' && (
            <Field label="Whose workspace">
              <Select value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">Choose…</option>
                {people.map((m) => (
                  <option key={m.user_id} value={`person:${m.user_id}`}>
                    {m.full_name || m.email}
                  </option>
                ))}
                {(apps.data?.apps ?? []).map((a) => (
                  <option key={a.app_id} value={`app:${a.app_id}`}>{`App: ${a.name}`}</option>
                ))}
              </Select>
            </Field>
          )}
          {where === 'some' && (
            <Field label="Group or profile">
              <Select value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="">Choose…</option>
                {groupChoices.map((g) => (
                  <option key={g.id} value={`group:${g.id}`}>{`Group: ${g.name}`}</option>
                ))}
                {profileChoices.map((p) => (
                  <option key={p.id} value={`profile:${p.id}`}>{`Profile: ${p.name}`}</option>
                ))}
              </Select>
            </Field>
          )}
          <p className="help-line" data-testid="when-line">
            {many ? 'Nobody is woken: each workspace runs it the next time it wakes.' : 'Runs now, waking the workspace if it is asleep.'}
          </p>
          <Field label="Command" error={problem} hint={<CommandLimit value={command} />}>
            <CommandEditor value={command} onChange={setCommand} onRun={submit} placeholder="apt-get install -y jq" />
          </Field>
          <div className="command-actions">
            <Button type="submit" variant="primary" busy={run.isPending || queue.isPending}>
              {many ? 'Queue' : 'Run'}
            </Button>
            <span className="command-hint">
              <kbd>{RUN_KEY}</kbd> to {many ? 'queue' : 'run'} · Enter is a new line
            </span>
          </div>
        </form>
      </DetailSection>

      <DetailSection
        title="History"
        actions={
          isAdmin && (
            <HeaderTabs
              label="Which history"
              value={history}
              onChange={setHistory}
              tabs={[
                { value: 'commands', label: 'Commands', count: log.data?.length },
                { value: 'jobs', label: 'Batch jobs', count: jobs.data?.length },
              ]}
            />
          )
        }
        description="Everything run here is recorded with who ran it."
      >
        {(history === 'commands' || !isAdmin) &&
          (log.isSuccess && commandItems.length === 0 ? (
            <PageEmpty icon="terminal" title="Nothing has run yet" hint="Commands you run appear here with their result." />
          ) : (
            <Feed label="Commands" items={commandItems} open={open} onToggle={(id) => setOpen(open === id ? null : id)} />
          ))}
        {history === 'jobs' &&
          isAdmin &&
          (jobs.isSuccess && jobItems.length === 0 ? (
            <PageEmpty icon="stack" title="No batch jobs" hint="Choose a group or profile, or the whole organisation, above to queue one." />
          ) : (
            <Feed label="Batch jobs" items={jobItems} open={openJob} onToggle={(id) => setOpenJob(openJob === id ? null : id)} />
          ))}
      </DetailSection>

      {confirming && (
        <ConfirmDialog
          danger
          title={where === 'one' ? `Run as admin on ${targetName}'s workspace?` : `Run as admin on ${affected}?`}
          confirmLabel={many ? 'Queue' : 'Run'}
          busy={run.isPending || queue.isPending}
          onConfirm={confirm}
          onCancel={() => setConfirming(false)}
          consequence={
            <>
              <pre className="code-block">{command}</pre>
              <p>
                It runs with full admin (root) rights in {affected}
                {many ? ', each the next time it wakes.' : ', waking it if it is asleep.'}
              </p>
            </>
          }
        />
      )}
    </PageShell>
  )
}
