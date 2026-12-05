/**
 * Adding a named secret (a name and a value) or replacing one's value (the
 * value alone), on a page of its own under the thing whose secret it is.
 * The value only goes in: the server never sends one back, and nothing here
 * shows the old one.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { NamedSecretList } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { PasswordInput, TextInput } from '../../ui/inputs'
import { PageLoading, PageShell, type Crumb } from '../../ui/PageShell'
import { useToast } from '../../ui/useToast'

/** What an environment variable may be called; the server also keeps a few names for the VM itself. */
const NAME = /^[A-Z_][A-Z0-9_]{0,127}$/

export interface SecretPlace {
  /** The API's secrets collection, e.g. `/portal/groups/g-1/secrets`. */
  path: string
  /** The crumbs down to the secrets themselves, e.g. Groups › Engineering › Secrets. */
  crumbs: Crumb[]
  /** Where the secrets are listed: Cancel, Escape and saving go back there. */
  back: string
  /** Who gets the secret, as a sentence. */
  who: string
}

/** The page: `replacing` names the secret whose value is replaced; without it, a new one is added. */
export function SecretForm({ place, replacing }: { place: SecretPlace; replacing?: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [value, setValue] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [valueError, setValueError] = useState<string | null>(null)
  const secrets = useQuery({
    queryKey: ['secrets', place.path],
    queryFn: () => client.get<NamedSecretList>(place.path).then((r) => r.data),
  })
  const taken = (secrets.data?.secrets ?? []).map((s) => s.name)

  const save = useMutation({
    mutationFn: (body: { name: string; value: string }) => {
      // One of the four PUT …/secrets/{name} routes, by the place: built like SecretsSection's delete.
      const target = `${place.path}/${encodeURIComponent(body.name)}`
      return client.put(target, { value: body.value })
    },
    onSuccess: (_data, body) => {
      void queryClient.invalidateQueries({ queryKey: ['secrets', place.path] })
      toast({ title: replacing ? 'Value replaced' : 'Secret added', body: `${body.name} is given to sessions that start from now on.` })
      navigate(place.back)
    },
    // A refused name (one kept for the VM, say) is about the name; replacing has only the value.
    onError: (err: unknown) => (replacing ? setValueError : setNameError)(refusalOf(err, 'The secret was not saved. Try again.')),
  })

  const title = replacing ? `Replace the value of ${replacing}` : 'Add secret'
  const shell = (children: React.ReactNode) => (
    <PageShell
      title={title}
      subtitle={`${place.who} Its value is never shown again after saving.`}
      crumbs={[...place.crumbs, { label: replacing ? `Replace ${replacing}` : 'Add secret' }]}
      onEscape={() => navigate(place.back)}
    >
      {children}
    </PageShell>
  )

  if (secrets.isError) return shell(<Banner title="The secrets could not be read.">{refusalOf(secrets.error)}</Banner>)
  if (!secrets.data) return shell(<PageLoading label="Loading the secrets…" />)
  if (replacing && !taken.includes(replacing)) {
    return shell(<Banner title={`There is no secret named ${replacing}.`}>It may have been removed. Add it again instead.</Banner>)
  }

  const submit = () => {
    if (save.isPending) return
    const chosen = replacing ?? name.trim()
    let problem: string | null = null
    if (!replacing) {
      if (!NAME.test(chosen)) problem = 'Use capital letters, digits and underscores, not starting with a digit — like GITHUB_TOKEN.'
      else if (taken.includes(chosen)) problem = `There is already a secret named ${chosen}. Replace its value instead.`
    }
    setNameError(problem)
    setValueError(value === '' ? 'Enter the value.' : null)
    if (problem || value === '') return
    save.mutate({ name: chosen, value })
  }

  return shell(
    <form
      className="form-stack"
      noValidate
      aria-label={title}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {!replacing && (
        <Field label="Name" hint="The environment variable's name, like GITHUB_TOKEN." error={nameError}>
          <TextInput
            mono
            value={name}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setName(e.target.value)
              setNameError(null)
            }}
          />
        </Field>
      )}
      <Field label="Value" hint="It is never shown again after saving." error={valueError}>
        <PasswordInput
          value={value}
          autoFocus={!!replacing}
          autoComplete="new-password"
          spellCheck={false}
          onChange={(e) => {
            setValue(e.target.value)
            setValueError(null)
          }}
        />
      </Field>
      <div className="form-actions">
        <Link className="button button--secondary" to={place.back}>
          Cancel
        </Link>
        <Button type="submit" variant="primary" busy={save.isPending}>
          {replacing ? 'Replace value' : 'Add secret'}
        </Button>
      </div>
    </form>,
  )
}
