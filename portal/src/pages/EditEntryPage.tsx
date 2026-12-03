import { useState } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { AgentModelField } from '../components/AgentModelField'
import { ContentEditor } from '../components/ContentEditor'
import { MainAgentSpecialists } from '../components/entry/MainAgentSpecialists'
import { ToolWarning } from '../components/entry/ToolWarning'
import { agentNameOf, entryLabel } from '../components/group/entryDescription'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useKnownTools } from '../hooks/useKnownTools'
import { unknownTools } from '../lib/agentTools'
import { KIND_BY_ID } from '../lib/entryKinds'
import type { ContentType, OrgGroupDetail, OrgGroupEntry, OrgGroupEntryList } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Callout } from '../ui/Callout'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'
import { PageLoading, PageShell, type Crumb } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import { Switch } from '../ui/Switch'
import { countOf } from '../utils/plural'

export function EditEntryPage() {
  const { id: groupId, entryId } = useParams<{ id: string; entryId: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  // The API answers entries a group at a time; sharing the group page's
  // query means opening an entry from there reads the list it already has.
  const entryQuery = useQuery({
    queryKey: ['group-entries', groupId],
    queryFn: () => client.get<OrgGroupEntryList>(`/portal/groups/${groupId}/entries`).then((r) => r.data),
    select: (list) => list.entries.find((entry) => entry.id === entryId) ?? null,
    enabled: !!groupId && !!entryId,
  })
  const groupQuery = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
    enabled: !!groupId,
  })
  // The same cached list, whole: the main agent picks from the group's other agents.
  const listQuery = useQuery({
    queryKey: ['group-entries', groupId],
    queryFn: () => client.get<OrgGroupEntryList>(`/portal/groups/${groupId}/entries`).then((r) => r.data),
    enabled: !!groupId && !!entryQuery.data?.is_main,
  })
  useDocumentTitle(entryQuery.data?.entry_name ?? 'Entry')

  const entriesPath = `/groups/${groupId}?tab=entries`
  const crumbs: Crumb[] = [
    { label: 'Groups', to: '/groups' },
    ...(groupQuery.data ? [{ label: groupQuery.data.name, to: `/groups/${groupId}` }] : []),
    { label: 'Configuration', to: entriesPath },
  ]

  if (entryQuery.isLoading || groupQuery.isLoading) {
    return (
      <PageShell title="Entry" crumbs={crumbs}>
        <PageLoading label="Loading entry…" />
      </PageShell>
    )
  }

  if (entryQuery.isError || !entryQuery.data) {
    return (
      <PageShell title="Entry not found" crumbs={crumbs}>
        <Banner title="This entry may have been deleted or never existed." />
        <div>
          <Link className="button button--secondary button--md" to={entriesPath}>
            Back to entries
          </Link>
        </div>
      </PageShell>
    )
  }

  return (
    <EditEntryForm
      groupId={groupId!}
      group={groupQuery.data}
      crumbs={crumbs}
      entry={entryQuery.data}
      otherAgents={(listQuery.data?.entries ?? [])
        .filter((other) => other.kind === 'agents' && !other.is_main)
        .map(agentNameOf)}
      onDone={() => {
        queryClient.invalidateQueries({ queryKey: ['group-entries', groupId] })
        navigate(entriesPath)
      }}
    />
  )
}

interface EditEntryFormProps {
  groupId: string
  group: OrgGroupDetail | undefined
  crumbs: Crumb[]
  entry: OrgGroupEntry
  /** The names of the group's other agents, which the main agent may call. */
  otherAgents: string[]
  /** Saved without warnings, deleted or reset: back to the group's entries. */
  onDone: () => void
}

function EditEntryForm({ groupId, group, crumbs, entry, otherAgents, onDone }: EditEntryFormProps) {
  const navigate = useNavigate()
  // The group holds what igni ships: reading an entry is the point, saving is not.
  const readOnly = !!group?.is_default
  const [content, setContent] = useState(entry.content)
  const [enabled, setEnabled] = useState(entry.enabled)
  const [model, setModel] = useState<string | null>(entry.model)
  const [agents, setAgents] = useState<string[] | null>(entry.agents ?? null)
  const isMain = !!entry.is_main
  const [contentError, setContentError] = useState<string | null>(null)
  const [warnings, setWarnings] = useState<string[]>([])
  const [deleting, setDeleting] = useState(false)

  const kind = entry.kind
  const spec = KIND_BY_ID[kind]
  const knownTools = useKnownTools(kind)
  const badTools = unknownTools(content, knownTools)
  const contentType: ContentType = entry.content_type ?? spec?.contentType ?? 'markdown'
  const entriesPath = `/groups/${groupId}?tab=entries`
  const groupName = group?.name ?? 'this group'
  const people = group ? `The ${countOf(group.member_count, 'person', 'people')} in ${groupName}` : `Everyone in ${groupName}`

  const updateMutation = useMutation({
    mutationFn: () =>
      client
        .patch<OrgGroupEntryList>(`/portal/groups/${groupId}/entries/${entry.id}`, {
          content,
          enabled,
          // An empty string clears it: null already means "not supplied" on a partial update.
          ...(kind === 'agents' ? { model: model ?? '' } : {}),
          ...(isMain ? { agents } : {}),
        })
        .then((r) => r.data),
    onSuccess: (data) => {
      // A warning nobody reads is not a warning: stay and say it.
      if (data.warnings?.length) {
        setWarnings(data.warnings)
        return
      }
      onDone()
    },
    onError: (err) => setContentError(refusalOf(err, 'Failed to update entry')),
  })

  const resetMutation = useMutation({
    mutationFn: () => client.post(`/portal/groups/${groupId}/entries/${entry.id}/reset`),
    onSuccess: () => onDone(),
    onError: (err) => setContentError(refusalOf(err, 'It was not reset. Try again.')),
  })

  const deleteMutation = useMutation({
    mutationFn: () => client.delete(`/portal/groups/${groupId}/entries/${entry.id}`),
    onSuccess: () => onDone(),
  })

  const handleSubmit = () => {
    if (!content.trim()) {
      setContentError('Content is required')
      return
    }
    setContentError(null)
    updateMutation.mutate()
  }

  return (
    <PageShell
      title={entryLabel(entry)}
      subtitle={
        isMain
          ? 'The main agent: every session in the group talks to it'
          : `${spec?.label ?? kind} · lands in ${spec?.path ?? 'the group'} as ${contentType}`
      }
      crumbs={[...crumbs, { label: entryLabel(entry) }]}
      onEscape={() => navigate(entriesPath)}
    >
      {readOnly && <Callout>This is what igni ships: read-only. Copy the group to make a version you can edit.</Callout>}

      {warnings.map((warning) => (
        <Banner key={warning} title="Saved, but this will not run" onDismiss={() => setWarnings((rest) => rest.filter((w) => w !== warning))}>
          {warning}
        </Banner>
      ))}

      <form
        className="form-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (!readOnly) handleSubmit()
        }}
      >
        <DetailSection title="What it is">
          {/* The API has no rename: an entry is known by its name to every synced computer. */}
          <Field label="Entry name" hint={readOnly ? undefined : "An entry's name cannot be changed."}>
            <TextInput value={entry.entry_name} readOnly aria-readonly="true" />
          </Field>
          {kind === 'agents' && <AgentModelField value={model} onChange={setModel} groupDefault={group?.default_model} disabled={readOnly} />}
          <SettingRow
            label="On for this group"
            hint="When it is off, members do not get it."
            control={<Switch label="On for this group" checked={enabled} disabled={readOnly} onChange={setEnabled} />}
          />
        </DetailSection>

        {isMain && (
          <DetailSection title="Agents it calls">
            <MainAgentSpecialists available={otherAgents} value={agents} onChange={setAgents} disabled={readOnly} />
          </DetailSection>
        )}

        <DetailSection title="Content">
          {badTools.length > 0 && <ToolWarning names={badTools} known={knownTools} />}
          <ContentEditor
            value={content}
            onChange={(next) => {
              setContent(next)
              setContentError(null)
            }}
            contentType={contentType}
            readOnly={readOnly}
            error={contentError}
          />
        </DetailSection>

        <div className="form-actions">
          {readOnly ? (
            <Link className="button button--secondary button--md" to={entriesPath}>
              Back
            </Link>
          ) : (
            <>
              {isMain ? (
                <Button
                  variant="secondary"
                  busy={resetMutation.isPending}
                  disabled={updateMutation.isPending}
                  onClick={() => resetMutation.mutate()}
                  style={{ marginRight: 'auto' }}
                >
                  Reset to default
                </Button>
              ) : (
                <Button variant="danger" disabled={updateMutation.isPending} onClick={() => setDeleting(true)} style={{ marginRight: 'auto' }}>
                  Delete
                </Button>
              )}
              <Link className="button button--secondary button--md" to={entriesPath}>
                Cancel
              </Link>
              <Button type="submit" variant="primary" busy={updateMutation.isPending}>
                Save entry
              </Button>
            </>
          )}
        </div>
      </form>

      {deleting && (
        <ConfirmDialog
          title={`Delete ${entry.entry_name}?`}
          consequence={`${people} lose it on their next sync. This can't be undone.`}
          confirmLabel="Delete"
          danger
          busy={deleteMutation.isPending}
          error={deleteMutation.isError ? refusalOf(deleteMutation.error, 'Failed to delete entry') : undefined}
          onCancel={() => setDeleting(false)}
          onConfirm={() => deleteMutation.mutate()}
        />
      )}
    </PageShell>
  )
}
