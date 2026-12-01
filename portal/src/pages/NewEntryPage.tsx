import { useState } from 'react'
import { useParams, useNavigate, Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { unknownTools } from '../lib/agentTools'
import { ENTRY_KINDS, KIND_BY_ID } from '../lib/entryKinds'
import {
  checkNewEntry,
  INITIAL_NEW_ENTRY_FORM,
  NO_NEW_ENTRY_ERRORS,
  withKind,
  type NewEntryErrors,
  type NewEntryField,
  type NewEntryForm,
} from '../lib/newEntryForm'
import { useKnownTools } from '../hooks/useKnownTools'
import { AgentModelField } from '../components/AgentModelField'
import { ContentEditor } from '../components/ContentEditor'
import { PluginSourceFields } from '../components/entry/PluginSourceFields'
import { ShippedGroupNotice } from '../components/entry/ShippedGroupNotice'
import { ToolWarning } from '../components/entry/ToolWarning'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { CreateOrgGroupEntryRequest, EntryKind, OrgGroupDetail, OrgGroupEntryList } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { Select, TextInput } from '../ui/inputs'
import { PageShell } from '../ui/PageShell'

export function NewEntryPage() {
  const { id: groupId } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const entriesPath = `/groups/${groupId}?tab=entries`
  useDocumentTitle('New entry')

  // For the breadcrumb, the shipped-group guard, and the model field,
  // which shows what an agent inherits when it names none of its own.
  const groupQuery = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
    enabled: !!groupId,
  })

  const [form, setForm] = useState<NewEntryForm>(INITIAL_NEW_ENTRY_FORM)
  const [errors, setErrors] = useState<NewEntryErrors>(NO_NEW_ENTRY_ERRORS)
  const [warnings, setWarnings] = useState<string[]>([])

  const edit = (changes: Partial<NewEntryForm>, clears?: NewEntryField) => {
    setForm((current) => ({ ...current, ...changes }))
    if (clears) setErrors((current) => ({ ...current, [clears]: null }))
  }

  const createMutation = useMutation({
    mutationFn: (request: CreateOrgGroupEntryRequest) =>
      client.post<OrgGroupEntryList>(`/portal/groups/${groupId}/entries`, request).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['group-entries', groupId] })
      // Saved either way. But if something in it will not work — a tool
      // igni does not have, say — leaving the page would flash the
      // warning past somebody on their way out. Stay, and say so.
      if (data.warnings?.length) {
        setWarnings(data.warnings)
        return
      }
      navigate(entriesPath)
    },
    onError: (err) => setErrors((current) => ({ ...current, content: refusalOf(err, 'Failed to create entry') })),
  })

  const { kind, content } = form
  const spec = KIND_BY_ID[kind]
  const knownTools = useKnownTools(kind)
  const badTools = unknownTools(content, knownTools)

  const handleKindChange = (next: EntryKind) => {
    if (kind === 'plugins' || next === 'plugins') setErrors((current) => ({ ...current, sourceUrl: null }))
    setForm((current) => withKind(current, next))
  }

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    const check = checkNewEntry(form)
    if (!check.ok) {
      setErrors((current) => ({ ...current, [check.field]: check.message }))
      return
    }
    setErrors(NO_NEW_ENTRY_ERRORS)
    createMutation.mutate(check.request)
  }

  if (groupQuery.data?.is_default) return <ShippedGroupNotice groupId={groupId} groupName={groupQuery.data.name} />

  const groupName = groupQuery.data?.name
  return (
    <PageShell
      title="New entry"
      subtitle={`Something ${groupName ?? 'this group'}'s members get: an agent, a skill, an MCP server, a plugin or a setting.`}
      crumbs={[
        { label: 'Groups', to: '/groups' },
        ...(groupName ? [{ label: groupName, to: `/groups/${groupId}` }] : []),
        { label: 'New entry' },
      ]}
      onEscape={() => navigate(entriesPath)}
    >
      {warnings.map((warning) => (
        <Banner
          key={warning}
          title="Saved, but this will not run"
          onDismiss={() => setWarnings((rest) => rest.filter((w) => w !== warning))}
        >
          {warning}
        </Banner>
      ))}

      <form className="form-stack" noValidate onSubmit={handleSubmit}>
        <DetailSection title="What it is">
          <Field label="Kind" hint={spec.description}>
            <Select value={kind} onChange={(e) => handleKindChange(e.target.value as EntryKind)}>
              {ENTRY_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Entry name" error={errors.name}>
            <TextInput
              value={form.entryName}
              onChange={(e) => edit({ entryName: e.currentTarget.value }, 'name')}
              placeholder="e.g. code-reviewer, github-mcp"
              autoFocus
            />
          </Field>

          {kind === 'agents' && (
            <AgentModelField value={form.model} onChange={(model) => edit({ model })} groupDefault={groupQuery.data?.default_model} />
          )}

          {kind === 'plugins' && (
            <PluginSourceFields
              value={form.pluginSource}
              onChange={(pluginSource) => edit({ pluginSource }, pluginSource.url !== form.pluginSource.url ? 'sourceUrl' : undefined)}
              urlError={errors.sourceUrl}
            />
          )}
        </DetailSection>

        <DetailSection
          title="Content"
          description={
            <>
              Lands in <span className="mono">{spec.path}</span> on every computer in the group, as {spec.contentType}.
            </>
          }
        >
          {badTools.length > 0 && <ToolWarning names={badTools} known={knownTools} />}
          <ContentEditor
            value={content}
            onChange={(next) => edit({ content: next }, 'content')}
            contentType={spec.contentType}
            error={errors.content}
            action={
              <Button size="sm" variant="ghost" onClick={() => edit({ content: spec.template }, 'content')}>
                Load template
              </Button>
            }
          />
        </DetailSection>

        <div className="form-actions">
          <Link className="button button--secondary button--md" to={entriesPath}>
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={createMutation.isPending}>
            Create entry
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
