/**
 * A group's, an app's, a VM profile's or a person's named secrets: their
 * names, when and by whom each was set, and removing one behind a confirm.
 * Adding one and replacing a value are pages of their own (SecretPage),
 * under `pagesAt`. Values only go in: the server never sends one back.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { NamedSecret, NamedSecretList, SecretUsedBy } from '../../types'
import { Button } from '../../ui/Button'
import { Chip } from '../../ui/Chip'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'
import { useToast } from '../../ui/useToast'
import { addressText } from './addresses'

/** "updated 5 min ago by ada@acme.com". */
function updated(secret: NamedSecret): string {
  return `Updated ${formatRelative(secret.updated_at)}${secret.updated_by ? ` by ${secret.updated_by}` : ''}`
}

/** "the task Nightly sync (ada@acme.com)" or "the workflow onboard (space cust-1)". */
function job(use: SecretUsedBy): string {
  const what = use.use_kind === 'scheduled_task' ? 'task' : 'workflow'
  const whose = use.producer_kind === 'space' ? `space ${use.producer_name}` : use.producer_name
  return `the ${what} ${use.use_name} (${whose})`
}

/** Which jobs run with it by name, so replacing or removing it is not a surprise. */
function usedBy(secret: NamedSecret): string | null {
  const uses = secret.used_by ?? []
  if (uses.length === 0) return null
  const shown = uses.slice(0, 3).map(job)
  const more = uses.length - shown.length
  return `Used by ${shown.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`
}

/** Where a sealed secret may be used; no workspace gets it. */
function sealedFor(secret: NamedSecret): string {
  const count = secret.services?.length ?? 0
  const services = count === 0 ? 'No service can use it' : count === 1 ? 'One service can use it' : `${count} services can use it`
  const where = addressText(secret.addresses ?? []).split('\n').filter(Boolean)
  return where.length === 0 ? `${services}.` : `${services}, with ${where.join(', ')}.`
}

/** Says where the secrets go: whose workspaces, or a whole sentence of its own (a person's). */
type Audience =
  | {
      /** Whose workspaces get them: "this group's", "this app's", "this profile's". */
      whose: string
      who?: never
    }
  | {
      /** Who gets them, as a sentence, e.g. "Only your own cloud igni's agents get these…". */
      who: string
      whose?: never
    }

export function SecretsSection({
  path,
  pagesAt,
  search = '',
  title = 'Secrets',
  lockable = false,
  sealedOnlyPath,
  sealedOnlyLevel,
  ...audience
}: {
  /** The API's secrets collection for this scope, e.g. `/portal/groups/g-1/secrets`. */
  path: string
  /** Where this scope's secret pages are: `new` adds one, a secret's name replaces its value, e.g. `/groups/g-1/secrets`. */
  pagesAt: string
  /** A query those pages keep, e.g. a super admin's `?org=`. */
  search?: string
  title?: string
  /** Whether a secret here may be locked against the levels below: the organisation's, a profile's and a group's. */
  lockable?: boolean
  /** Where "only sealed secrets" is set for this level, when it may be; `sealedOnlyLevel` is what the list calls it. */
  sealedOnlyPath?: string
  sealedOnlyLevel?: 'profile' | 'group'
} & Audience) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [removing, setRemoving] = useState<string | null>(null)
  const secrets = useQuery({
    queryKey: ['secrets', path],
    queryFn: () => client.get<NamedSecretList>(path).then((r) => r.data),
  })
  const list = secrets.data?.secrets ?? []
  const remove = useMutation({
    mutationFn: (name: string) => {
      const target = `${path}/${encodeURIComponent(name)}`
      return client.delete(target)
    },
    onSuccess: (_data, name) => {
      setRemoving(null)
      void queryClient.invalidateQueries({ queryKey: ['secrets', path] })
      toast({ title: 'Secret removed', body: list.find((s) => s.name === name)?.sealed ? `No service can use ${name} any more.` : `${name} is no longer given to new sessions.` })
    },
  })

  const lock = useMutation({
    mutationFn: ({ name, locked }: { name: string; locked: boolean }) => {
      const target = `${path}/${encodeURIComponent(name)}/lock`
      return client.put(target, { locked })
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['secrets', path] }),
    onError: (err: unknown) => toast({ title: 'The lock was not changed', body: refusalOf(err, 'Try again.') }),
  })
  const only = secrets.data?.sealed_only ?? []
  const sealOnly = useMutation({
    mutationFn: (sealed_only: boolean) => client.put(sealedOnlyPath ?? '', { sealed_only }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['secrets'] }),
    onError: (err: unknown) => toast({ title: 'The setting was not changed', body: refusalOf(err, 'Try again.') }),
  })

  return (
    <DetailSection
      title={title}
      count={secrets.isSuccess ? list.length : undefined}
      description={`${audience.who ?? `Agents in ${audience.whose} workspaces get these as environment variables in their shell commands.`} A value is never shown again after saving: replace it to change it.`}
      actions={
        <Link className="button button--secondary button--sm" to={`${pagesAt}/new${search}`}>
          Add secret
        </Link>
      }
    >
      {secrets.isError && <p className="ui-error">{refusalOf(secrets.error, 'The secrets could not be read.')}</p>}
      {secrets.isSuccess && sealedOnlyPath && (
        <SettingRow
          label="Only sealed secrets"
          hint="New secrets here, and at every level below, must be sealed. Those already there stay."
          control={
            <Switch
              label="Only sealed secrets"
              checked={!!sealedOnlyLevel && only.includes(sealedOnlyLevel)}
              disabled={sealOnly.isPending}
              onChange={(on) => sealOnly.mutate(on)}
            />
          }
        />
      )}
      {secrets.isSuccess && list.length === 0 && <p className="help-line">No secrets yet.</p>}
      {list.map((secret) => (
        <SettingRow
          key={secret.name}
          label={
            <>
              <span className="mono">{secret.name}</span> {secret.sealed && <Chip>Sealed</Chip>} {secret.locked && <Chip>Locked</Chip>}
            </>
          }
          hint={
            secret.sealed ? (
              <>
                {updated(secret)}
                <br />
                {sealedFor(secret)}
              </>
            ) : usedBy(secret) ? (
              <>
                {updated(secret)}
                <br />
                <span data-testid={`used-by-${secret.name}`}>{usedBy(secret)}</span>
              </>
            ) : (
              updated(secret)
            )
          }
          control={
            <>
              {lockable && (
                <Button
                  size="sm"
                  disabled={lock.isPending}
                  onClick={() => lock.mutate({ name: secret.name, locked: !secret.locked })}
                  aria-label={`${secret.locked ? 'Unlock' : 'Lock'} ${secret.name}`}
                >
                  {secret.locked ? 'Unlock' : 'Lock'}
                </Button>
              )}
              <Link
                className="button button--secondary button--sm"
                to={`${pagesAt}/${encodeURIComponent(secret.name)}${search}`}
                aria-label={`Replace the value of ${secret.name}`}
              >
                Replace value
              </Link>
              <Button size="sm" variant="danger" onClick={() => setRemoving(secret.name)} aria-label={`Remove ${secret.name}`}>
                Remove
              </Button>
            </>
          }
        />
      ))}

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing}?`}
          consequence={
            <p>
              {list.find((s) => s.name === removing)?.sealed
                ? `No service can use ${removing} any more.`
                : `Agents stop getting ${removing} in sessions that start from now on.`}{' '}
              Its value cannot be recovered.
              {(() => {
                const secret = list.find((s) => s.name === removing)
                const line = secret ? usedBy(secret) : null
                return line ? ` ${line.replace(/^Used by/, 'It is named by')} Their runs will not start until it is back.` : ''
              })()}
            </p>
          }
          confirmLabel="Remove"
          danger
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error, 'The secret was not removed. Try again.') : undefined}
          onCancel={() => {
            remove.reset()
            setRemoving(null)
          }}
          onConfirm={() => remove.mutate(removing)}
        />
      )}
    </DetailSection>
  )
}
