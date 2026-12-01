/**
 * Server › Run across organisations: one command queued for every cloud
 * workspace in every organisation on this server, a super admin's only.
 *
 * The only place the platform scope exists: an organisation's own
 * Commands tab acts within that organisation, even for a super admin.
 * Nobody is woken; each workspace runs it at its next wake. The confirm
 * names the reach and needs the command typed again. Each organisation's
 * copy of the job is listed, and can be cancelled, on its own page.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { CommandEditor, CommandLimit } from '../components/commands/CommandEditor'
import { MAX_COMMAND, RUN_KEY } from '../components/commands/commandText'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { DeploymentOrg, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

const TITLE = 'Run across organisations'

export function ServerCommandsPage() {
  useDocumentTitle(TITLE)
  const queryClient = useQueryClient()
  const toast = useToast()
  const [command, setCommand] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const isSuperAdmin = me.data?.is_super_admin === true
  const orgs = useQuery({
    queryKey: ['deployment-orgs'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: isSuperAdmin,
  })
  const queue = useMutation({
    mutationFn: () =>
      client.post<{ jobs: unknown[] }>('/vm/jobs', { scope: { kind: 'platform', id: null }, command }).then((r) => r.data),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['vm-jobs'] })
      setConfirming(false)
      setCommand('')
      toast({
        title: 'Queued in every organisation',
        body: `${countOf(data?.jobs?.length ?? 0, 'organisation')} reached. Each one's Cloud workspaces › Commands shows how it went there.`,
      })
    },
    onError: () => setConfirming(false),
  })

  if (me.data && !isSuperAdmin) {
    return (
      <PageShell title={TITLE} serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="Running a command across organisations is for the people who manage this igni server." />
      </PageShell>
    )
  }

  const reach = orgs.data ? ` (${countOf(orgs.data.length, 'organisation')} now)` : ''

  function submit() {
    if (!command.trim()) return setProblem('Type the command to run.')
    if (command.length > MAX_COMMAND)
      return setProblem("This is longer than 16 KB, the most the server takes. Shorten it, or put it in a profile's setup script.")
    setProblem(null)
    setConfirming(true)
  }

  return (
    <PageShell
      title={TITLE}
      serverScope
      subtitle="Queue a command with full admin (root) rights for every cloud workspace in every organisation on this server."
    >
      {queue.isError && <Banner title="Not queued">{refusalOf(queue.error)}</Banner>}

      <DetailSection
        title="Run in every organisation"
        description={`Every workspace in every organisation${reach}. An organisation's own Cloud workspaces › Commands only ever reaches that organisation.`}
      >
        <form
          aria-label="Run in every organisation"
          className="form-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <p className="help-line" data-testid="when-line">
            Nobody is woken: each workspace runs it the next time it wakes. An organisation created later is not reached.
          </p>
          <Field label="Command" error={problem} hint={<CommandLimit value={command} />}>
            <CommandEditor value={command} onChange={setCommand} onRun={submit} placeholder="apt-get update" />
          </Field>
          <div className="command-actions">
            <Button type="submit" variant="primary" busy={queue.isPending}>
              Queue
            </Button>
            <span className="command-hint">
              <kbd>{RUN_KEY}</kbd> to queue · Enter is a new line
            </span>
          </div>
        </form>
      </DetailSection>

      {confirming && (
        <ConfirmDialog
          danger
          title="Run as admin in every organisation?"
          confirmLabel="Queue"
          typeToConfirm={command.trim()}
          busy={queue.isPending}
          onConfirm={() => queue.mutate()}
          onCancel={() => setConfirming(false)}
          consequence={
            <>
              <pre className="code-block">{command}</pre>
              <p>
                It runs with full admin (root) rights in every workspace in every organisation on this server{reach}, each
                the next time it wakes. Type the command again to confirm.
              </p>
            </>
          }
        />
      )}
    </PageShell>
  )
}
