/**
 * Every organisation on this server, for the people who manage it.
 *
 * An organisation owns email domains: someone signing in with an address
 * on one joins it, and no two organisations share a domain. Each opens
 * on its own page, where its name and domains are changed.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { useOrg } from '../auth/useOrg'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { DeploymentOrg, UserMe } from '../types'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { Chip } from '../ui/Chip'
import { Icon } from '../ui/Icon'
import { Menu, type MenuEntry } from '../ui/Menu'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { SearchTool } from '../ui/SearchTool'
import { countOf } from '../utils/plural'

/** "3 waiting" for an organisation with starts waiting for room; nothing otherwise. */
function waitingOf(org: DeploymentOrg): string | null {
  return org.waiting ? `${org.waiting.toLocaleString()} waiting` : null
}

export function OrganisationsPage() {
  useDocumentTitle('Organisations')
  const { organizations, switchOrg } = useOrg()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()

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

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Organisations" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who manage this igni server." />
      </PageShell>
    )
  }

  // Its name and domains are on its own page; the menu only switches the portal to it.
  const menuFor = (org: DeploymentOrg): MenuEntry[] =>
    organizations.some((o) => o.id === org.id)
      ? [{ label: 'Work in it', icon: 'chevronRight', description: 'Switch the portal to this organisation', onSelect: () => switchOrg(org.id) }]
      : []

  const orgCard = (org: DeploymentOrg) => (
    <Card
      key={org.id}
      name={org.display_name}
      to={`/organisations/${org.id}`}
      description={org.domains.length ? 'Joins automatically:' : 'No domain: people join by invite only'}
      chips={
        org.domains.length > 0 && (
          <span className="chip-row" aria-label={`Domains of ${org.display_name}`}>
            {org.domains.map((d) => (
              <Chip key={d}>{d}</Chip>
            ))}
          </span>
        )
      }
      meta={[countOf(org.members, 'member'), org.slug, waitingOf(org)]}
      actions={
        menuFor(org).length > 0 && (
          <Menu
            label={`Actions for ${org.display_name}`}
            items={menuFor(org)}
            trigger={(props) => <Button {...props} variant="icon" size="sm" label={`Actions for ${org.display_name}`} icon={<Icon name="more" />} />}
          />
        )
      }
    />
  )

  return (
    <PageShell
      title="Organisations"
      subtitle="Every organisation on this server, and the email domains that join each one."
      serverScope
      tools={<SearchTool value={query} onChange={setQuery} placeholder="Search organisations" />}
      actions={
        <Link className="button button--primary button--md" to="/organisations/new">
          <Icon name="plus" />
          Create organisation
        </Link>
      }
    >
      <Callout>
        Each organisation owns one or more email domains. Anyone who signs in with an address at that domain joins it
        automatically.
      </Callout>

      {orgs.data && (
        <CardGrid label="Organisations">
          {orgs.data.filter((o) => !q || `${o.display_name} ${o.domains.join(' ')}`.toLowerCase().includes(q)).map(orgCard)}
        </CardGrid>
      )}
    </PageShell>
  )
}
