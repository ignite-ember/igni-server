/**
 * Adding a named secret (a name and a value) or replacing one's value (the
 * value alone), on a page of its own under the thing whose secret it is.
 * The value only goes in: the server never sends one back, and nothing here
 * shows the old one. A new secret is sealed unless the person says otherwise:
 * no workspace gets it, and a service they choose uses it in a function.
 *
 * A service may link here with `?name=…&service=…&address=host:port`, so that
 * a person only adds the value; everything filled in is shown, and theirs to
 * change, before they save.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { NamedSecretList, SecretServices } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { PasswordInput, TextInput } from '../../ui/inputs'
import { PageLoading, PageShell, type Crumb } from '../../ui/PageShell'
import { RadioCards } from '../../ui/RadioCards'
import { useToast } from '../../ui/useToast'
import { addressText, parseAddresses } from './addresses'
import { SealedFields } from './SealedFields'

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
  /** The services a sealed one may name, when they are not those of the caller's own organisation. */
  services?: string
}

/** What a sealed secret is, in place of who gets it. */
const SEALED = 'No workspace gets it and nobody can read it: a service you choose uses it in a function.'

/** The PUT body: what is left out stays as it was. */
interface SecretBody {
  value: string
  sealed?: boolean
  services?: string[]
  addresses?: { host: string; port: number }[]
}

/** The page: `replacing` names the secret whose value is replaced; without it, a new one is added. */
export function SecretForm({ place, replacing }: { place: SecretPlace; replacing?: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [params] = useSearchParams()
  const [name, setName] = useState(replacing ? '' : (params.get('name') ?? ''))
  const [value, setValue] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [valueError, setValueError] = useState<string | null>(null)
  const [kind, setKind] = useState<'sealed' | 'normal'>('sealed')
  // Null until edited: then what the secret has now, or what the link that opened the page filled in.
  const [chosenServices, setChosenServices] = useState<string[] | null>(null)
  const [typedAddresses, setTypedAddresses] = useState<string | null>(null)
  const [addressError, setAddressError] = useState<string | null>(null)
  const secrets = useQuery({
    queryKey: ['secrets', place.path],
    queryFn: () => client.get<NamedSecretList>(place.path).then((r) => r.data),
  })
  const servicesPath = place.services ?? '/portal/secret-services'
  const offered = useQuery({
    queryKey: ['secret-services', servicesPath],
    queryFn: () => client.get<SecretServices>(servicesPath).then((r) => r.data.services),
  })
  const taken = (secrets.data?.secrets ?? []).map((s) => s.name)
  const current = replacing ? secrets.data?.secrets.find((s) => s.name === replacing) : undefined
  const sealedOnly = (secrets.data?.sealed_only ?? []).length > 0
  const sealed = replacing ? current?.sealed === true : sealedOnly || kind === 'sealed'
  const services = chosenServices ?? current?.services ?? (replacing ? [] : params.getAll('service'))
  const addresses = typedAddresses ?? (replacing ? addressText(current?.addresses ?? []) : params.getAll('address').join('\n'))
  // One the secret names already stays shown when the organisation approves it no more; a link's unknown one does too.
  const known = offered.data ?? []
  const listed = [...known, ...services.filter((id) => !known.some((s) => s.client_id === id)).map((id) => ({ client_id: id, name: `${id} (not approved)` }))]

  const save = useMutation({
    mutationFn: ({ name: secret, body }: { name: string; body: SecretBody }) => {
      // One of the four PUT …/secrets/{name} routes, by the place: built like SecretsSection's delete.
      const target = `${place.path}/${encodeURIComponent(secret)}`
      return client.put(target, body)
    },
    onSuccess: (_data, { name: secret }) => {
      void queryClient.invalidateQueries({ queryKey: ['secrets', place.path] })
      toast({ title: replacing ? 'Value replaced' : 'Secret added', body: sealed ? `${secret} is sealed: only the services you chose can use it.` : `${secret} is given to sessions that start from now on.` })
      navigate(place.back)
    },
    // A refused name (one kept for the VM, say) is about the name; replacing has only the value.
    onError: (err: unknown) => (replacing ? setValueError : setNameError)(refusalOf(err, 'The secret was not saved. Try again.')),
  })

  const title = replacing ? `Replace the value of ${replacing}` : 'Add secret'
  const shell = (children: React.ReactNode) => (
    <PageShell
      title={title}
      subtitle={`${sealed ? SEALED : place.who} Its value is never shown again after saving.`}
      crumbs={[...place.crumbs, { label: replacing ? `Replace ${replacing}` : 'Add secret' }]}
      onEscape={() => navigate(place.back)}
    >
      {children}
    </PageShell>
  )

  if (secrets.isError) return shell(<Banner title="The secrets could not be read.">{refusalOf(secrets.error)}</Banner>)
  if (offered.isError) return shell(<Banner title="The services could not be read.">{refusalOf(offered.error)}</Banner>)
  if (!secrets.data || !offered.data) return shell(<PageLoading label="Loading the secrets…" />)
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
    const parsed = parseAddresses(addresses)
    setAddressError(sealed && parsed.wrong !== undefined ? `“${parsed.wrong}” is not a host and a port, like db.example.com:5432.` : null)
    if (problem || value === '' || (sealed && parsed.wrong !== undefined)) return
    const body: SecretBody = sealed ? { value, sealed: true, services, addresses: parsed.addresses } : { value }
    save.mutate({ name: chosen, body })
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
        <Field label="Name" hint="Capital letters, digits and underscores, like GITHUB_TOKEN." error={nameError}>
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
      {!replacing && !sealedOnly && (
        <RadioCards
          legend="Who can use it"
          value={kind}
          onChange={setKind}
          options={[
            { value: 'sealed', title: 'Sealed', description: 'A service can use it, nobody can read it.' },
            { value: 'normal', title: 'For agents', description: place.who },
          ]}
        />
      )}
      {!replacing && sealedOnly && <p className="help-line">New secrets here must be sealed: a service can use it, nobody can read it.</p>}
      {sealed && (
        <SealedFields
          services={listed}
          chosen={services}
          onChosen={setChosenServices}
          addresses={addresses}
          onAddresses={(text) => {
            setTypedAddresses(text)
            setAddressError(null)
          }}
          addressError={addressError}
        />
      )}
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
