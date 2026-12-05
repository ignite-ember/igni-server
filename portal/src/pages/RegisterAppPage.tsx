/**
 * Apps › Register app: a name, the person responsible for it and the app's
 * public key. Registering opens the new app's own page on its Extensions
 * tab, the next thing to decide. Only the public half of the key is ever
 * pasted here, so nothing has to be shown once.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { parsePublicJwks } from '../lib/publicJwks'
import type { OrgApp, TeamMemberList } from '../types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Select, Textarea, TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

interface Problems {
  name?: string
  owner?: string
  jwk?: string
}

const CRUMBS = [{ label: 'Apps', to: '/apps' }, { label: 'Register app' }]

export function RegisterAppPage() {
  useDocumentTitle('Register app')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const me = useMe()
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [jwk, setJwk] = useState('')
  const [problems, setProblems] = useState<Problems>({})
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const members = (team.data?.members ?? []).filter((m) => m.status === 'active')
  const back = () => navigate('/apps')

  const register = useMutation({
    mutationFn: (body: { name: string; owner_user_id: string; jwks: { keys: Record<string, unknown>[] } }) =>
      client.post<OrgApp>('/portal/apps', body).then((r) => r.data),
    onSuccess: (app) => {
      void queryClient.invalidateQueries({ queryKey: ['apps'] })
      toast({
        title: `${app.name} is registered`,
        body: `Compare the key thumbprint ${app.thumbprint} with the one the app printed. Next, choose which extensions this app may use.`,
      })
      navigate(`/apps/${app.app_id}?tab=extensions`)
    },
    onError: (err: unknown) => {
      // The server refuses an owner outside the organisation, or a key (taken, too many, not a public key): each at its field.
      const message = refusalOf(err, 'The app was not registered. Try again.')
      setProblems(/owner/i.test(message) ? { owner: message } : { jwk: message })
    },
  })

  if (me.data && me.data.role !== 'admin') {
    return (
      <PageShell title="Register app" crumbs={CRUMBS} onEscape={back}>
        <PageEmpty icon="lock" title="Organisation admins only" hint="Apps are registered by an admin of the organisation." />
      </PageShell>
    )
  }

  const submit = () => {
    if (register.isPending) return
    const jwks = parsePublicJwks(jwk)
    const next: Problems = {
      name: name.trim() ? undefined : 'Give it a name people will recognise.',
      owner: owner ? undefined : 'Choose who is responsible for it.',
      jwk: typeof jwks === 'string' ? jwks : undefined,
    }
    setProblems(next)
    if (next.name || next.owner || typeof jwks === 'string') return
    register.mutate({ name: name.trim(), owner_user_id: owner, jwks })
  }

  return (
    <PageShell
      title="Register app"
      subtitle="A bot your developers built with the igni SDK. It acts only as itself, with the key pair it made."
      crumbs={CRUMBS}
      onEscape={back}
    >
      <form
        className="form-stack"
        noValidate
        aria-label="Register app"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label="Name" error={problems.name}>
          <TextInput
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setProblems((p) => ({ ...p, name: undefined }))
            }}
            placeholder="Review bot"
            autoFocus
          />
        </Field>
        <Field label="Owner" hint="The person responsible for this app." error={problems.owner}>
          <Select
            value={owner}
            onChange={(e) => {
              setOwner(e.target.value)
              setProblems((p) => ({ ...p, owner: undefined }))
            }}
          >
            <option value="">Choose a member</option>
            {members.map((m) => (
              <option key={m.user_id} value={m.user_id}>
                {m.full_name || m.email}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="App's public key (from the developer)"
          hint='Paste the key the app printed. It starts with {"kty". The private half never leaves the app.'
          error={problems.jwk}
        >
          <Textarea
            mono
            value={jwk}
            onChange={(e) => {
              setJwk(e.target.value)
              setProblems((p) => ({ ...p, jwk: undefined }))
            }}
            rows={5}
            spellCheck={false}
          />
        </Field>
        <div className="form-actions">
          <Link className="button button--secondary" to="/apps">
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={register.isPending}>
            Register app
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
