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
import type { NamedSecret, NamedSecretList } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { SettingRow } from '../../ui/SettingRow'
import { useToast } from '../../ui/useToast'

/** "updated 5 min ago by ada@acme.com". */
function updated(secret: NamedSecret): string {
  return `Updated ${formatRelative(secret.updated_at)}${secret.updated_by ? ` by ${secret.updated_by}` : ''}`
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
  ...audience
}: {
  /** The API's secrets collection for this scope, e.g. `/portal/groups/g-1/secrets`. */
  path: string
  /** Where this scope's secret pages are: `new` adds one, a secret's name replaces its value, e.g. `/groups/g-1/secrets`. */
  pagesAt: string
  /** A query those pages keep, e.g. a super admin's `?org=`. */
  search?: string
  title?: string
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
      toast({ title: 'Secret removed', body: `${name} is no longer given to new sessions.` })
    },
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
      {secrets.isSuccess && list.length === 0 && <p className="help-line">No secrets yet.</p>}
      {list.map((secret) => (
        <SettingRow
          key={secret.name}
          label={<span className="mono">{secret.name}</span>}
          hint={updated(secret)}
          control={
            <>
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
          consequence={<p>Agents stop getting {removing} in sessions that start from now on. Its value cannot be recovered.</p>}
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
