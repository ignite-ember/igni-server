/**
 * Cloud workspace profiles: how big each workspace is and whether it
 * reaches the internet. An org admin defines them as cards, each opening
 * its own page; who gets which is the Assignments tab's. Apps' and
 * extensions' setup requests wait here for approval,
 * and a profile whose build was refused says so on its card. A super admin
 * may open any organisation's with `?org=`.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { usersOf } from '../components/profiles/assignments'
import { profilePath } from '../components/profiles/paths'
import { awaitingOf } from '../components/profiles/privilegedAreas'
import { appCleanupLine, gb, pauseLine, sizeLine, sleepLine } from '../components/profiles/units'
import { VmProfileRequests } from '../components/VmProfileRequests'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { UserMe, VmProfile, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

function packageCount(p: VmProfile): number {
  return p.packages.apt.length + p.packages.pip.length + p.packages.npm.length
}

/** "/etc/ssl/private/key.pem, /etc/profile.d/corp.sh and 2 more". */
function shortPaths(paths: string[], max = 2): string[] {
  return paths.length <= max ? paths : [...paths.slice(0, max), `and ${paths.length - max} more`]
}

/** A refused build waiting for a super admin: the paths, and for a super admin the way to the approval. */
function WaitingNotice({ profile, to, isSuperAdmin }: { profile: VmProfile; to: string; isSuperAdmin: boolean }) {
  const waiting = awaitingOf(profile)
  if (waiting.length === 0) return null
  return (
    <div className="card-waiting" role="status" aria-label={`${profile.name} is waiting for a super admin`}>
      <span className="card-waiting-title">Waiting for a super admin</span>
      <span className="small muted">Its last build was refused for {countOf(waiting.length, 'privileged change')}:</span>
      <ul className="card-waiting-paths">
        {shortPaths(waiting.map((w) => w.path)).map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
      {isSuperAdmin && (
        <Link className="button button--secondary button--sm card-waiting-action" to={to}>
          Review and approve
        </Link>
      )}
    </div>
  )
}

function ProfileCard({
  profile,
  data,
  to,
  isSuperAdmin,
  onEdit,
  onDelete,
}: {
  profile: VmProfile
  data: VmProfilesOverview
  to: string
  isSuperAdmin: boolean
  onEdit: () => void
  onDelete: () => void
}) {
  const users = usersOf(profile, data)
  const packages = packageCount(profile)
  return (
    <Card
      name={profile.name}
      to={to}
      extra={awaitingOf(profile).length > 0 ? <WaitingNotice profile={profile} to={to} isSuperAdmin={isSuperAdmin} /> : undefined}
      tile={<Icon name="box" />}
      description={sizeLine(profile)}
      problem={profile.within_caps ? undefined : "It asks for more than this server allows; workspaces get the server's limits instead."}
      chips={
        <>
          {profile.is_default && <Chip>Org default</Chip>}
          {profile.internet ? (
            <Chip tone="attention">
              <span aria-label={`${profile.name} grants internet access`}>Internet on</span>
            </Chip>
          ) : (
            <Chip tone="faint">Internal only</Chip>
          )}
          {profile.terminal && <Chip>Terminal</Chip>}
          {profile.files === false && <Chip tone="faint">Files off</Chip>}
          {(profile.privileged_paths?.length ?? 0) > 0 && (
            <Chip tone="attention">
              <span aria-label={`${profile.name} may make privileged changes`}>Privileged changes</span>
            </Chip>
          )}
          {!profile.within_caps && <Chip tone="danger">Over this server&apos;s limits</Chip>}
        </>
      }
      meta={[
        sleepLine(profile.idle_before_pause_s),
        pauseLine(profile.pause_max_s),
        appCleanupLine(profile.erase_after_idle_days),
        packages > 0 ? countOf(packages, 'package') : null,
        profile.is_default ? null : users.length > 0 ? `Used by ${users.map((u) => u.name).join(', ')}` : 'Not used yet',
      ]}
      actions={
        <>
          <Button variant="icon" size="sm" label={`Edit ${profile.name}`} icon={<Icon name="pencil" />} onClick={onEdit} />
          {!profile.is_default && <Button variant="icon" size="sm" label={`Delete ${profile.name}`} icon={<Icon name="trash" />} onClick={onDelete} />}
        </>
      }
    />
  )
}

export function VmProfilesPage({ frame }: { frame?: PageFrame }) {
  useDocumentTitle(frame?.title ?? 'Cloud workspace profiles')
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [deleting, setDeleting] = useState<VmProfile | null>(null)
  const [error, setError] = useState<string | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const org = params.get('org')
  const orgId = org ?? me.data?.org_id ?? ''
  const overview = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: !!orgId,
  })
  const done = (message: string) => {
    void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
    setError(null)
    toast({ title: message })
  }
  const failed = (err: unknown) => setError(refusalOf(err))

  const remove = useMutation({
    mutationFn: (profileId: string) => client.delete(`/portal/orgs/${orgId}/vm-profiles/${profileId}`),
    onSuccess: () => {
      setDeleting(null)
      done('Profile deleted; its groups and apps are back on the org default')
    },
  })
  if (overview.isError) {
    return (
      <PageShell title={frame?.title ?? 'Cloud workspace profiles'} tabs={frame?.tabs}>
        <PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(overview.error, 'This page is not available to you.')} />
      </PageShell>
    )
  }

  const data = overview.data
  const profiles = data?.profiles ?? []
  const fallback = profiles.find((p) => p.is_default)

  return (
    <PageShell
      title={frame?.title ?? 'Cloud workspace profiles'}
      tabs={frame?.tabs}
      subtitle="Each person's assistant works in its own isolated cloud workspace. A profile sets its size and whether it can reach the internet."
      actions={
        <Button variant="primary" icon={<Icon name="plus" />} onClick={() => navigate(`/cloud-workspaces/profiles/new${org ? `?org=${encodeURIComponent(org)}` : ''}`)} disabled={!data}>
          New profile
        </Button>
      }
    >
      {error && (
        <Banner title="Not changed" onDismiss={() => setError(null)}>
          {error}
        </Banner>
      )}

      {orgId && <VmProfileRequests orgId={orgId} onDone={done} onFailed={failed} />}

      {data && (
        <>
          <CardGrid label="Cloud workspace profiles">
            {profiles.map((p) => (
              <ProfileCard
                key={p.id}
                profile={p}
                data={data}
                to={profilePath(p.id, org)}
                isSuperAdmin={me.data?.is_super_admin === true}
                onEdit={() => navigate(profilePath(p.id, org))}
                onDelete={() => {
                  remove.reset()
                  setDeleting(p)
                }}
              />
            ))}
          </CardGrid>
          <p className="help-line">
            This server allows up to {gb(data.caps.max_memory_mib)} and {countOf(data.caps.max_vcpus, 'CPU')} per workspace
            {data.caps.max_idle_before_pause_s !== null && `, asleep after at most ${sleepLine(data.caps.max_idle_before_pause_s).replace('Sleeps after ', '')}`}
            {data.caps.max_erase_after_idle_days != null && `, and deletes an app's workspace after at most ${data.caps.max_erase_after_idle_days} days unused`}.
          </p>
          <p className="help-line">
            Which profile each group and app gets is set on{' '}
            <Link className="text-link" to={`/cloud-workspaces?tab=assignments${org ? `&org=${encodeURIComponent(org)}` : ''}`}>
              Assignments
            </Link>
            .
          </p>
        </>
      )}

      {deleting && data && (
        <ConfirmDialog
          danger
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete profile"
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error) : null}
          onConfirm={() => remove.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
          consequence={(() => {
            const users = usersOf(deleting, data)
            return (
              <p>
                {users.length === 0
                  ? 'Nothing uses it.'
                  : `${users.map((u) => u.name).join(', ')} ${users.length === 1 ? 'uses' : 'use'} it and will move to the org default${fallback ? ` (${fallback.name})` : ''}.`}{' '}
                Workspaces change the next time they start or wake.
              </p>
            )
          })()}
        />
      )}
    </PageShell>
  )
}
