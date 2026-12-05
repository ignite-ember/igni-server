/**
 * One organisation's own page: its name, changed in place, and — for a super
 * admin — the email domains whose people join it, added and removed here.
 * An organisation's admin reaches it from the organisation switcher's
 * Rename; a super admin from Server › Organisations.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useOrg } from '../auth/useOrg'
import type { OrganisationPageState } from '../components/org/organisationPageState'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { DeploymentOrg, OrgChanged } from '../types'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useToast } from '../ui/useToast'

/** The name, saved on leaving the field or on Enter, as a person's own name is on Your account. */
function NameSection({ orgId, current, focus }: { orgId: string; current: string; focus: boolean }) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState<string | null>(null)
  // The name just saved, shown until the organisation is read again.
  const [committed, setCommitted] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, flash] = useSavedFlash()
  const shown = committed ?? current
  const value = draft ?? shown

  const rename = useMutation({
    mutationFn: (displayName: string) =>
      client.patch<OrgChanged>(`/portal/organizations/${orgId}`, { display_name: displayName }).then((r) => r.data),
    onSuccess: (org, sent) => {
      void queryClient.invalidateQueries({ queryKey: ['me'] })
      void queryClient.invalidateQueries({ queryKey: ['deployment-organizations'] })
      setCommitted(org.display_name ?? sent)
      setDraft(null)
      flash()
    },
    onError: (err) => setError(refusalOf(err, 'The name was not changed. Try again.')),
  })
  const commit = () => {
    if (rename.isPending || draft === null) return
    const next = draft.trim()
    if (!next) return setError('Give it a name')
    if (next === shown) return setDraft(null)
    setError(null)
    rename.mutate(next)
  }

  return (
    <DetailSection title="General">
      <SettingRow
        label="Name"
        hint="What its people see in the portal and the desktop app."
        saved={saved}
        error={error}
        control={
          <TextInput
            aria-label="Organisation name"
            value={value}
            placeholder="Acme Corp"
            style={{ width: 280 }}
            autoFocus={focus}
            onChange={(e) => {
              setDraft(e.target.value)
              setError(null)
            }}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
            }}
          />
        }
      />
    </DetailSection>
  )
}

function DomainsSection({ org }: { org: DeploymentOrg }) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const [domain, setDomain] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['deployment-organizations'] })

  const add = useMutation({
    mutationFn: (value: string) => client.post(`/portal/organizations/${org.id}/domains`, { domain: value }),
    onSuccess: (_r, value) => {
      void refresh()
      setDomain('')
      toast({ title: `${value} now joins ${org.display_name}` })
    },
    onError: (err) => setError(refusalOf(err, 'The domain was not added. Try again.')),
  })
  const remove = useMutation({
    mutationFn: (value: string) => client.delete(`/portal/organizations/${org.id}/domains/${value}`),
    onSuccess: (_r, value) => {
      void refresh()
      setRemoving(null)
      toast({ title: `${value} no longer joins ${org.display_name}`, body: 'Existing members stay.' })
    },
  })

  return (
    <DetailSection
      title="Email domains"
      count={org.domains.length}
      description={`Anyone who signs in with an address at one of these joins ${org.display_name} automatically. With none, people join by invite only.`}
    >
      {org.domains.map((d) => (
        <SettingRow
          key={d}
          label={<span className="mono">{d}</span>}
          control={
            <Button size="sm" variant="danger" aria-label={`Remove ${d} from ${org.display_name}`} onClick={() => setRemoving(d)}>
              Remove
            </Button>
          }
        />
      ))}
      <form
        className="field-with-button"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          const value = domain.trim().toLowerCase()
          if (!value) return setError('Enter a domain, like yourcompany.com')
          if (org.domains.includes(value)) return setError(`${value} already joins ${org.display_name}`)
          setError(null)
          add.mutate(value)
        }}
      >
        <Field label="Add a domain" hint={`From then on, anyone who signs in with an address at it joins ${org.display_name}.`} error={error}>
          <TextInput
            value={domain}
            placeholder="yourcompany.com"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setDomain(e.target.value)
              setError(null)
            }}
          />
        </Field>
        <Button type="submit" busy={add.isPending}>
          Add domain
        </Button>
      </form>

      {removing && (
        <ConfirmDialog
          title={`Stop new @${removing} sign-ins from joining ${org.display_name}?`}
          consequence="Existing members stay."
          confirmLabel="Remove domain"
          danger
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error) : undefined}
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

export function OrganisationPage() {
  const { orgId = '' } = useParams<{ orgId: string }>()
  const navigate = useNavigate()
  const state = (useLocation().state ?? {}) as OrganisationPageState
  const me = useMe()
  const { organizations } = useOrg()
  const isSuperAdmin = me.data?.is_super_admin === true
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: isSuperAdmin,
  })
  const own = organizations.find((o) => o.id === orgId)
  const listed = orgs.data?.find((o) => o.id === orgId)
  const name = listed?.display_name ?? own?.display_name ?? 'Organisation'
  useDocumentTitle(name)
  const back = state.from ?? (isSuperAdmin ? '/organisations' : '/dashboard')
  const shell = (children: React.ReactNode, subtitle?: string) => (
    <PageShell
      title={name}
      subtitle={subtitle}
      crumbs={isSuperAdmin ? [{ label: 'Organisations', to: '/organisations' }, { label: name }] : [{ label: name }]}
      serverScope={isSuperAdmin}
      onEscape={() => navigate(back)}
    >
      {children}
    </PageShell>
  )

  if (!me.data || (isSuperAdmin && !orgs.data && !orgs.isError)) return shell(<PageLoading label="Loading the organisation…" />)
  const canRename = isSuperAdmin || own?.role === 'admin'
  if (!canRename || (isSuperAdmin && !listed && !own)) {
    return shell(
      <PageEmpty
        icon="lock"
        title={own || listed ? 'Organisation admins only' : 'No such organisation'}
        hint={own || listed ? 'An admin of the organisation, or a super admin, changes it.' : 'It may have been deleted.'}
      />,
    )
  }

  return shell(
    <>
      <NameSection orgId={orgId} current={name} focus={state.rename === true} />
      {listed && <DomainsSection org={listed} />}
    </>,
    isSuperAdmin ? 'Its name, and the email domains whose people join it.' : 'Its name, as its people see it.',
  )
}
