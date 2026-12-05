/**
 * The organisation's apps: bots and automations that are not people. An
 * app acts only as itself and gets tokens with its own key pair — the same
 * mechanism an extension uses. Each is a card naming its group, if any,
 * and the cloud workspace profile it gets (its group's, while it is in
 * one); Register app opens its own page, and a registered app opens on
 * its own page.
 */

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { DOCS_URL } from '../components/layout/sidebarResources'
import { cloudProfileOf } from '../components/profiles/assignments'
import { ProfileChip } from '../components/profiles/ProfileChip'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { OrgAppList, UserMe, VmProfilesOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { Chip } from '../ui/Chip'
import { formatDay } from '../ui/dates'
import { Icon } from '../ui/Icon'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { SearchTool } from '../ui/SearchTool'

export function AppsPage() {
  useDocumentTitle('Apps')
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
  const orgId = me.data?.org_id ?? ''
  const profiles = useQuery({
    queryKey: ['vm-profiles', orgId],
    queryFn: () => client.get<VmProfilesOverview>(`/portal/orgs/${orgId}/vm-profiles`).then((r) => r.data),
    enabled: isAdmin && !!orgId,
  })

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
        <Link className="button button--primary button--md" to="/apps/new">
          <Icon name="plus" />
          Register app
        </Link>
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
                (app.group_name || profiles.data) && (
                  <>
                    {app.group_name && (
                      <Chip title={`Works in the ${app.group_name} group's setup`}>
                        <Icon name="people" size={12} />
                        {app.group_name}
                      </Chip>
                    )}
                    {profiles.data && (
                      <ProfileChip overview={profiles.data} profileId={cloudProfileOf(app, profiles.data)} fromGroup={app.group_name ?? undefined} />
                    )}
                  </>
                )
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
    </PageShell>
  )
}
