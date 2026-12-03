import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { KIND_BY_ID, KIND_ORDER, prettySource } from '../../lib/entryKinds'
import type { OrgGroupDetail, OrgGroupEntry, OrgGroupEntryList } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { Card } from '../../ui/Card'
import { Chip } from '../../ui/Chip'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { formatRelative } from '../../ui/dates'
import { Icon } from '../../ui/Icon'
import { Menu, type MenuEntry } from '../../ui/Menu'
import { PageEmpty } from '../../ui/PageEmpty'
import { PageLoading } from '../../ui/PageShell'
import { Panel } from '../../ui/Panel'
import { countOf } from '../../utils/plural'
import { describedAs, entryLabel, mainFirst } from './entryDescription'

type Pending = { entry: OrgGroupEntry; action: 'delete' | 'off' }

/**
 * What the group gives its members, as cards: one panel per kind, because
 * an agent, an MCP server and a settings file are genuinely different
 * things. Turning one off or deleting it asks first and says who loses it.
 */
export function EntriesTab({ group, isAdmin }: { group: OrgGroupDetail; isAdmin: boolean }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const entriesQuery = useQuery({
    queryKey: ['group-entries', group.id],
    queryFn: () => client.get<OrgGroupEntryList>(`/portal/groups/${group.id}/entries`).then((r) => r.data),
  })
  const [pending, setPending] = useState<Pending | null>(null)

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['group-entries', group.id] })
    queryClient.invalidateQueries({ queryKey: ['group', group.id] })
  }
  const deleteMutation = useMutation({
    mutationFn: (entryId: string) => client.delete(`/portal/groups/${group.id}/entries/${entryId}`),
    onSuccess: () => {
      refresh()
      setPending(null)
    },
  })
  const resetMutation = useMutation({
    mutationFn: (entryId: string) => client.post(`/portal/groups/${group.id}/entries/${entryId}/reset`),
    onSuccess: refresh,
  })
  const toggleMutation = useMutation({
    mutationFn: ({ entryId, enabled }: { entryId: string; enabled: boolean }) =>
      client.patch(`/portal/groups/${group.id}/entries/${entryId}`, { enabled }),
    onSuccess: () => {
      refresh()
      setPending(null)
    },
  })

  const entries = entriesQuery.data?.entries ?? []
  // The Default group is what igni ships: shown, never changed.
  const canEdit = isAdmin && !group.is_default
  const people = countOf(group.member_count, 'person', 'people')

  if (entriesQuery.isPending) return <PageLoading />

  const menuFor = (entry: OrgGroupEntry): MenuEntry[] => [
    { label: 'Edit', icon: 'pencil', onSelect: () => navigate(`/groups/${group.id}/entries/${entry.id}/edit`) },
    entry.enabled
      ? { label: 'Turn off', icon: 'slash', onSelect: () => setPending({ entry, action: 'off' }) }
      : { label: 'Turn on', icon: 'check', onSelect: () => toggleMutation.mutate({ entryId: entry.id, enabled: true }) },
    { kind: 'divider' },
    // The main agent is never deleted: it goes back to what igni ships instead.
    entry.is_main
      ? { label: 'Reset to default', icon: 'refresh', onSelect: () => resetMutation.mutate(entry.id) }
      : { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setPending({ entry, action: 'delete' }) },
  ]

  return (
    <>
      {entriesQuery.isError && <Banner title="Could not load what this group gives" />}
      {resetMutation.isError && (
        <Banner title={refusalOf(resetMutation.error, 'It was not reset. Try again.')} onDismiss={() => resetMutation.reset()} />
      )}
      {toggleMutation.isError && !pending && (
        <Banner title={refusalOf(toggleMutation.error, 'That did not change. Try again.')} onDismiss={() => toggleMutation.reset()} />
      )}

      {group.is_default && (
        <Callout>
          This is what igni ships: read-only, and the group every other one starts from. Copy it to make a group you can
          change.
        </Callout>
      )}

      {entries.length === 0 ? (
        <PageEmpty
          icon="box"
          title="Nothing configured yet"
          hint={`Members of ${group.name} get nothing until you add agents, MCP servers, plugins or settings. What is here is exactly what they get.`}
        />
      ) : (
        KIND_ORDER.map((kind) => {
          const rows = mainFirst(entries.filter((e) => e.kind === kind))
          if (rows.length === 0) return null
          const spec = KIND_BY_ID[kind]
          return (
            <Panel key={kind} title={spec?.label ?? kind} count={countOf(rows.length, spec?.singular ?? kind, `${spec?.singular ?? kind}s`)} layout="grid">
              {rows.map((entry) => (
                <Card
                  key={entry.id}
                  name={entryLabel(entry)}
                  to={`/groups/${group.id}/entries/${entry.id}/edit`}
                  tile={<Icon name={spec?.icon ?? 'box'} />}
                  description={describedAs(entry.content)}
                  chips={
                    <>
                      {!entry.enabled && <Chip tone="faint">Off</Chip>}
                      {kind === 'agents' && <Chip>{entry.model ?? 'Group default model'}</Chip>}
                      {kind === 'plugins' && <Chip>{entry.source_url ? prettySource(entry.source_url) : 'Inline'}</Chip>}
                    </>
                  }
                  meta={[`Updated ${formatRelative(entry.updated_at)}`]}
                  actions={
                    canEdit && (
                      <Menu
                        label={`Actions for ${entryLabel(entry)}`}
                        items={menuFor(entry)}
                        trigger={(props) => (
                          <Button {...props} variant="icon" size="sm" label={`Actions for ${entryLabel(entry)}`} icon={<Icon name="more" />} />
                        )}
                      />
                    )
                  }
                />
              ))}
            </Panel>
          )
        })
      )}

      {entries.length > 0 && <p className="help-line">Exactly what {group.name}’s members get. Nothing else is shipped to them.</p>}

      {pending?.action === 'delete' && (
        <ConfirmDialog
          title={`Delete ${pending.entry.entry_name}?`}
          consequence={`The ${people} in ${group.name} lose it on their next sync. This can't be undone.`}
          confirmLabel="Delete"
          danger
          busy={deleteMutation.isPending}
          error={deleteMutation.isError ? refusalOf(deleteMutation.error, 'It was not deleted. Try again.') : undefined}
          onCancel={() => setPending(null)}
          onConfirm={() => deleteMutation.mutate(pending.entry.id)}
        />
      )}
      {pending?.action === 'off' && (
        <ConfirmDialog
          title={`Turn off ${pending.entry.entry_name}?`}
          consequence={`The ${people} in ${group.name} stop getting it on their next sync. It stays here, and you can turn it back on.`}
          confirmLabel="Turn off"
          busy={toggleMutation.isPending}
          error={toggleMutation.isError ? refusalOf(toggleMutation.error, 'It was not turned off. Try again.') : undefined}
          onCancel={() => setPending(null)}
          onConfirm={() => toggleMutation.mutate({ entryId: pending.entry.id, enabled: false })}
        />
      )}
    </>
  )
}
