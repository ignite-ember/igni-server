/**
 * The organisation's apps: bots and automations that are not people. An
 * app acts only as itself, is in no group, and gets tokens with its own
 * key pair — the same mechanism an extension uses. Each is a card; Register
 * app opens a dialog, and a registered app opens on its own page.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { DOCS_URL } from '../components/layout/sidebarResources'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { parsePublicJwks } from '../lib/publicJwks'
import type { OrgApp, OrgAppList, TeamMemberList, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { formatDay } from '../ui/dates'
import { Dialog } from '../ui/Dialog'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { Select, Textarea, TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { SearchTool } from '../ui/SearchTool'
import { useToast } from '../ui/useToast'

function RegisterAppDialog({
  onClose,
  onRegistered,
  returnFocusRef,
}: {
  onClose: () => void
  onRegistered: (app: OrgApp) => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const [name, setName] = useState('')
  const [owner, setOwner] = useState('')
  const [jwk, setJwk] = useState('')
  const [errors, setErrors] = useState<{ name?: string; owner?: string; jwk?: string }>({})
  const team = useQuery({
    queryKey: ['team'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const register = useMutation({
    mutationFn: (body: { name: string; owner_user_id: string; jwks: { keys: Record<string, unknown>[] } }) =>
      client.post<OrgApp>('/portal/apps', body).then((r) => r.data),
    onSuccess: onRegistered,
  })
  const members = (team.data?.members ?? []).filter((m) => m.status === 'active')

  return (
    <Dialog
      title="Register app"
      onClose={onClose}
      busy={register.isPending}
      returnFocusRef={returnFocusRef}
      onSubmit={() => {
        const jwks = parsePublicJwks(jwk)
        const next = {
          name: name.trim() ? undefined : 'Give it a name people will recognise.',
          owner: owner ? undefined : 'Choose who is responsible for it.',
          jwk: typeof jwks === 'string' ? jwks : undefined,
        }
        setErrors(next)
        if (next.name || next.owner || typeof jwks === 'string') return
        register.mutate({ name: name.trim(), owner_user_id: owner, jwks })
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={register.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={register.isPending}>
            Register
          </Button>
        </>
      }
    >
      <Field label="Name" error={errors.name}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Review bot" />
      </Field>
      <Field label="Owner" hint="The person responsible for this app." error={errors.owner}>
        <Select value={owner} onChange={(e) => setOwner(e.target.value)}>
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
        error={errors.jwk}
      >
        <Textarea mono value={jwk} onChange={(e) => setJwk(e.target.value)} rows={4} />
      </Field>
      {register.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(register.error, 'The app was not registered.')}
        </p>
      )}
    </Dialog>
  )
}

export function AppsPage() {
  useDocumentTitle('Apps')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()
  const registerRef = useRef<HTMLButtonElement>(null)
  const [registering, setRegistering] = useState(false)
  const [query, setQuery] = useState('')

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const apps = useQuery({
    queryKey: ['apps'],
    queryFn: () => client.get<OrgAppList>('/portal/apps').then((r) => r.data),
  })
  const isAdmin = me.data?.role === 'admin'

  if (me.data && !isAdmin) {
    return (
      <PageShell title="Apps">
        <PageEmpty icon="lock" title="Organisation admins only" hint="Apps are registered by an admin of the organisation." />
      </PageShell>
    )
  }

  const list = apps.data?.apps ?? []
  const q = query.trim().toLowerCase()
  const shown = q ? list.filter((a) => a.name.toLowerCase().includes(q) || a.owner_email?.toLowerCase().includes(q)) : list

  return (
    <PageShell
      title="Apps"
      subtitle="Bots your developers build with the igni SDK. Each runs under its own identity, not a person's."
      tools={list.length > 0 && <SearchTool value={query} onChange={setQuery} placeholder="Search apps" />}
      actions={
        <Button ref={registerRef} variant="primary" icon={<Icon name="plus" />} onClick={() => setRegistering(true)}>
          Register app
        </Button>
      }
    >
      {apps.isError && <Banner title="Could not load the apps">{refusalOf(apps.error)}</Banner>}
      {list.length === 0 && apps.isSuccess ? (
        <PageEmpty
          icon="grid"
          title="No apps yet"
          hint="A developer creates an app with the igni SDK, which gives them a key to paste here."
          action={
            <a className="text-link" href={DOCS_URL} target="_blank" rel="noopener noreferrer">
              Read the docs ↗
            </a>
          }
        />
      ) : (
        <CardGrid label="Apps">
          {shown.map((app) => (
            <Card
              key={app.app_id}
              name={app.name}
              to={`/apps/${app.app_id}`}
              description={`Owner: ${app.owner_email ?? 'nobody'}`}
              chips={
                app.group_name ? (
                  <Chip title={`Works in the ${app.group_name} group's setup`}>
                    <Icon name="people" size={12} />
                    {app.group_name}
                  </Chip>
                ) : undefined
              }
              meta={[
                <span key="key" className="mono" title="Key thumbprint">
                  {app.thumbprint}
                </span>,
                `Registered ${formatDay(app.created_at)}`,
              ]}
            />
          ))}
        </CardGrid>
      )}
      {q && shown.length === 0 && list.length > 0 && <p className="help-line">No app matches “{query}”.</p>}

      {registering && (
        <RegisterAppDialog
          returnFocusRef={registerRef}
          onClose={() => setRegistering(false)}
          onRegistered={(app) => {
            setRegistering(false)
            void queryClient.invalidateQueries({ queryKey: ['apps'] })
            toast({
              title: `${app.name} is registered`,
              body: `Compare the key thumbprint ${app.thumbprint} with the one the app printed. Next, choose which extensions this app may use.`,
            })
            navigate(`/apps/${app.app_id}`)
          }}
        />
      )}
    </PageShell>
  )
}
