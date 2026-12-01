/**
 * Every organisation on this server, for the people who manage it.
 *
 * An organisation owns email domains: someone signing in with an address
 * on one joins it, and no two organisations share a domain. A domain
 * somebody's address is on cannot be removed.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useOrg } from '../auth/useOrg'
import { CreateOrgDialog } from '../components/org/CreateOrgDialog'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { DeploymentOrg, UserMe } from '../types'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Dialog } from '../ui/Dialog'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/inputs'
import { Menu, type MenuEntry } from '../ui/Menu'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { Table, type Column } from '../ui/Table'
import { useToast } from '../ui/useToast'
import { countOf } from '../utils/plural'

type Pending = { kind: 'add'; org: DeploymentOrg } | { kind: 'remove'; org: DeploymentOrg; domain: string }

export function OrganisationsPage() {
  useDocumentTitle('Organisations')
  const queryClient = useQueryClient()
  const toast = useToast()
  const { organizations, switchOrg } = useOrg()
  const [creating, setCreating] = useState(false)
  const [pending, setPending] = useState<Pending | null>(null)
  const [domain, setDomain] = useState('')
  const [domainError, setDomainError] = useState<string | null>(null)
  const createRef = useRef<HTMLButtonElement>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: me.data?.is_super_admin === true,
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['deployment-organizations'] })
  const close = () => {
    setPending(null)
    setDomain('')
    setDomainError(null)
  }
  const add = useMutation({
    mutationFn: ({ org, value }: { org: DeploymentOrg; value: string }) =>
      client.post(`/portal/organizations/${org.id}/domains`, { domain: value }),
    onSuccess: (_r, { org, value }) => {
      refresh()
      close()
      toast({ title: `${value} now joins ${org.display_name}` })
    },
    onError: (err) => setDomainError(refusalOf(err)),
  })
  const remove = useMutation({
    mutationFn: ({ org, value }: { org: DeploymentOrg; value: string }) =>
      client.delete(`/portal/organizations/${org.id}/domains/${value}`),
    onSuccess: () => {
      refresh()
      close()
    },
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Organisations" serverScope>
        <PageEmpty title="Super admins only" hint="This page is for the people who manage this igni server." />
      </PageShell>
    )
  }

  const menuFor = (org: DeploymentOrg): MenuEntry[] => [
    ...(organizations.some((o) => o.id === org.id)
      ? [{ label: 'Open', icon: 'chevronRight', description: 'Switch to this organisation', onSelect: () => switchOrg(org.id) } as MenuEntry]
      : []),
    { label: 'Add domain…', icon: 'plus', onSelect: () => setPending({ kind: 'add', org }) },
    ...org.domains.map(
      (d): MenuEntry => ({
        label: `Remove ${d}…`,
        ariaLabel: `Remove ${d} from ${org.display_name}`,
        icon: 'trash',
        danger: true,
        onSelect: () => setPending({ kind: 'remove', org, domain: d }),
      }),
    ),
  ]

  const columns: Column<DeploymentOrg>[] = [
    {
      key: 'name',
      header: 'Name',
      width: '30%',
      render: (org) => (
        <>
          <span className="cell-truncate">{org.display_name}</span>
          <span className="cell-sub">{org.slug}</span>
        </>
      ),
    },
    { key: 'members', header: 'Members', width: '16%', render: (org) => countOf(org.members, 'member') },
    {
      key: 'domains',
      header: 'Joins automatically',
      render: (org) =>
        org.domains.length ? (
          <span className="chip-row" aria-label={`Domains of ${org.display_name}`}>
            {org.domains.map((d) => (
              <Chip key={d}>{d}</Chip>
            ))}
          </span>
        ) : (
          <span className="faint">No domain: people join by invite only</span>
        ),
    },
    {
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '48px',
      actions: true,
      render: (org) => (
        <Menu
          label={`Actions for ${org.display_name}`}
          items={menuFor(org)}
          trigger={(props) => <Button {...props} variant="icon" size="sm" label={`Actions for ${org.display_name}`} icon={<Icon name="more" />} />}
        />
      ),
    },
  ]

  return (
    <PageShell
      title="Organisations"
      subtitle="Every organisation on this server, and the email domains that join each one."
      serverScope
      actions={
        <Button ref={createRef} variant="primary" icon={<Icon name="plus" />} onClick={() => setCreating(true)}>
          Create organisation
        </Button>
      }
    >
      <Callout>
        Each organisation owns one or more email domains. Anyone who signs in with an address at that domain joins it
        automatically.
      </Callout>

      {orgs.data && <Table label="Organisations" columns={columns} rows={orgs.data} rowKey={(o) => o.id} />}

      {pending?.kind === 'add' && (
        <Dialog
          title={`Add a domain to ${pending.org.display_name}`}
          onClose={close}
          busy={add.isPending}
          onSubmit={() => {
            const value = domain.trim().toLowerCase()
            if (!value) return setDomainError('Enter a domain, like yourcompany.com')
            add.mutate({ org: pending.org, value })
          }}
          footer={
            <>
              <Button onClick={close} disabled={add.isPending}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" busy={add.isPending}>
                Add domain
              </Button>
            </>
          }
        >
          <p>From now on, anyone who signs in with an address at this domain joins {pending.org.display_name}.</p>
          <Field label="Domain" error={domainError}>
            <TextInput value={domain} placeholder="yourcompany.com" onChange={(e) => setDomain(e.target.value)} />
          </Field>
        </Dialog>
      )}

      {pending?.kind === 'remove' && (
        <ConfirmDialog
          title={`Stop new @${pending.domain} sign-ins from joining ${pending.org.display_name}?`}
          consequence="Existing members stay."
          confirmLabel="Remove domain"
          danger
          busy={remove.isPending}
          error={remove.isError ? refusalOf(remove.error) : undefined}
          onCancel={() => {
            remove.reset()
            close()
          }}
          onConfirm={() => remove.mutate({ org: pending.org, value: pending.domain })}
        />
      )}

      {creating && <CreateOrgDialog onClose={() => setCreating(false)} returnFocusRef={createRef} />}
    </PageShell>
  )
}
