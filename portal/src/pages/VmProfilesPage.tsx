/**
 * Cloud workspace profiles: how big each workspace is and whether it
 * reaches the internet. An org admin defines them as cards, each opening
 * its own page, and gives one to each group and app (a person gets their
 * group's); apps' and extensions' setup requests wait here for approval,
 * and a profile whose build was refused says so on its card. A super admin
 * may open any organisation's with `?org=`.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { profilePath } from '../components/profiles/paths'
import { awaitingOf } from '../components/profiles/privilegedAreas'
import { appCleanupLine, gb, pauseLine, sizeLine, sleepLine } from '../components/profiles/units'
import { VmProfileRequests } from '../components/VmProfileRequests'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { ProducerAssignment, UserMe, VmProfile, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { Select } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell, type PageFrame } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

function packageCount(p: VmProfile): number {
  return p.packages.apt.length + p.packages.pip.length + p.packages.npm.length
}

/** Who a profile reaches: the groups and apps given it by name. */
function usersOf(profile: VmProfile, data: VmProfilesOverview): ProducerAssignment[] {
  return [...data.groups, ...data.apps].filter((a) => a.vm_profile_id === profile.id)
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

/** One group's or app's profile, saved as it changes; giving internet access asks first and names who gets it. */
function AssignmentRow({
  row,
  kind,
  profiles,
  fallback,
  onAssign,
}: {
  row: ProducerAssignment
  kind: 'groups' | 'apps'
  profiles: VmProfile[]
  fallback: VmProfile | undefined
  onAssign: (profileId: string | null) => Promise<unknown>
}) {
  const [saved, flash] = useSavedFlash()
  const [asking, setAsking] = useState<VmProfile | null>(null)
  const commit = (profileId: string | null) => onAssign(profileId).then(flash, () => undefined)
  const choose = (profileId: string | null) => {
    const next = profiles.find((p) => p.id === profileId) ?? fallback
    const current = profiles.find((p) => p.id === row.vm_profile_id) ?? fallback
    if (next?.internet && !current?.internet) setAsking(next)
    else void commit(profileId)
  }
  return (
    <>
      <SettingRow
        label={row.name}
        saved={saved}
        control={
          <Select aria-label={`Profile of ${row.name}`} value={row.vm_profile_id ?? ''} onChange={(e) => choose(e.target.value || null)}>
            <option value="">{fallback ? `Org default (${fallback.name})` : 'Org default'}</option>
            {profiles
              .filter((p) => !p.is_default)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
          </Select>
        }
      />
      {asking && (
        <ConfirmDialog
          danger
          title={`Give ${row.name} internet access?`}
          confirmLabel="Give internet access"
          onConfirm={() => {
            const id = asking.is_default ? null : asking.id
            setAsking(null)
            void commit(id)
          }}
          onCancel={() => setAsking(null)}
          consequence={
            <p>
              {kind === 'groups' ? `Everyone in ${row.name}` : row.name} gets a cloud workspace on {asking.name}, which can reach the
              internet, so code it runs may send data out. It applies the next time each workspace starts or wakes.
            </p>
          }
        />
      )}
    </>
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
  const assign = useMutation({
    mutationFn: ({ kind, id, profileId }: { kind: 'groups' | 'apps'; id: string; profileId: string | null }) =>
      kind === 'groups'
        ? client.put(`/portal/orgs/${orgId}/groups/${id}/vm-profile`, { profile_id: profileId })
        : client.put(`/portal/orgs/${orgId}/apps/${id}/vm-profile`, { profile_id: profileId }),
    onSuccess: () => {
      setError(null)
      void queryClient.invalidateQueries({ queryKey: ['vm-profiles', orgId] })
    },
    onError: failed,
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

          <DetailSection title="Who gets which profile" description="A person gets their group's profile. Changes save at once.">
            <h3 className="detail-section-title">Groups</h3>
            {data.groups.length === 0 && <p className="help-line">No groups yet.</p>}
            {data.groups.map((row) => (
              <AssignmentRow
                key={row.id}
                row={row}
                kind="groups"
                profiles={profiles}
                fallback={fallback}
                onAssign={(profileId) => assign.mutateAsync({ kind: 'groups', id: row.id, profileId })}
              />
            ))}
            <h3 className="detail-section-title" style={{ marginTop: 'var(--space-8)' }}>
              Apps
            </h3>
            {data.apps.length === 0 && <p className="help-line">No apps yet.</p>}
            {data.apps.map((row) => (
              <AssignmentRow
                key={row.id}
                row={row}
                kind="apps"
                profiles={profiles}
                fallback={fallback}
                onAssign={(profileId) => assign.mutateAsync({ kind: 'apps', id: row.id, profileId })}
              />
            ))}
          </DetailSection>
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
