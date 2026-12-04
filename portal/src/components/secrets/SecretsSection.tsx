/**
 * A group's, an app's, a VM profile's or a person's named secrets: their
 * names, when and by whom each was set, adding one, replacing a value and
 * removing one. Values only go in: the server never sends one back.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { NamedSecret, NamedSecretList } from '../../types'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatRelative } from '../../ui/dates'
import { DetailSection } from '../../ui/DetailSection'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { PasswordInput, TextInput } from '../../ui/inputs'
import { SettingRow } from '../../ui/SettingRow'
import { useToast } from '../../ui/useToast'

/** What an environment variable may be called; the server also keeps a few names for the VM itself. */
const NAME = /^[A-Z_][A-Z0-9_]{0,127}$/

type Editing = { kind: 'add' } | { kind: 'replace'; name: string }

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
  title = 'Secrets',
  ...audience
}: {
  /** The API's secrets collection for this scope, e.g. `/portal/groups/g-1/secrets`. */
  path: string
  title?: string
} & Audience) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [editing, setEditing] = useState<Editing | null>(null)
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
        <Button size="sm" onClick={() => setEditing({ kind: 'add' })}>
          Add secret
        </Button>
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
              <Button size="sm" onClick={() => setEditing({ kind: 'replace', name: secret.name })} aria-label={`Replace the value of ${secret.name}`}>
                Replace value
              </Button>
              <Button size="sm" variant="danger" onClick={() => setRemoving(secret.name)} aria-label={`Remove ${secret.name}`}>
                Remove
              </Button>
            </>
          }
        />
      ))}

      {editing && (
        <SecretDialog
          path={path}
          editing={editing}
          taken={list.map((s) => s.name)}
          onClose={() => setEditing(null)}
          onSaved={(name) => {
            setEditing(null)
            void queryClient.invalidateQueries({ queryKey: ['secrets', path] })
            toast({ title: editing.kind === 'add' ? 'Secret added' : 'Value replaced', body: `${name} is given to sessions that start from now on.` })
          }}
        />
      )}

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

/** Adding a secret (a name and a value) or replacing one's value (the value alone). */
function SecretDialog({
  path,
  editing,
  taken,
  onClose,
  onSaved,
}: {
  path: string
  editing: Editing
  taken: string[]
  onClose: () => void
  onSaved: (name: string) => void
}) {
  const [name, setName] = useState(editing.kind === 'replace' ? editing.name : '')
  const [value, setValue] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [valueError, setValueError] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (body: { name: string; value: string }) => {
      const target = `${path}/${encodeURIComponent(body.name)}`
      return client.put(target, { value: body.value })
    },
    onSuccess: (_data, body) => onSaved(body.name),
  })

  const submit = () => {
    if (save.isPending) return
    const chosen = name.trim()
    let problem: string | null = null
    if (editing.kind === 'add') {
      if (!NAME.test(chosen)) problem = 'Use capital letters, digits and underscores, not starting with a digit — like GITHUB_TOKEN.'
      else if (taken.includes(chosen)) problem = `There is already a secret named ${chosen}. Replace its value instead.`
    }
    setNameError(problem)
    setValueError(value === '' ? 'Enter the value.' : null)
    if (problem || value === '') return
    save.mutate({ name: chosen, value })
  }

  return (
    <Dialog
      title={editing.kind === 'add' ? 'Add secret' : `Replace the value of ${editing.name}`}
      onClose={onClose}
      busy={save.isPending}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {editing.kind === 'add' ? 'Add secret' : 'Replace value'}
          </Button>
        </>
      }
    >
      {editing.kind === 'add' && (
        <Field label="Name" hint="The environment variable's name, like GITHUB_TOKEN." error={nameError}>
          <TextInput mono value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
      )}
      <Field label="Value" hint="It is never shown again after saving." error={valueError}>
        <PasswordInput value={value} onChange={(e) => setValue(e.target.value)} autoComplete="new-password" spellCheck={false} />
      </Field>
      {save.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(save.error, 'The secret was not saved.')}
        </p>
      )}
    </Dialog>
  )
}
