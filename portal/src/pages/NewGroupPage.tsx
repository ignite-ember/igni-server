import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { OrgGroupList } from '../types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Select, TextInput } from '../ui/inputs'
import { PageShell } from '../ui/PageShell'
import { RadioCards } from '../ui/RadioCards'
import { useToast } from '../ui/useToast'

type Start = 'copy' | 'empty'

export function NewGroupPage() {
  useDocumentTitle('New group')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [start, setStart] = useState<Start>('copy')
  // Which group to copy; empty until the list arrives, then Default.
  const [templateId, setTemplateId] = useState('')

  const groupsQuery = useQuery({
    queryKey: ['groups', 'templates'],
    queryFn: () => client.get<OrgGroupList>('/portal/groups').then((r) => r.data),
  })
  const groups = groupsQuery.data?.groups ?? []
  const chosen = templateId || groups.find((g) => g.is_default)?.id || groups[0]?.id || ''

  const createMutation = useMutation({
    mutationFn: (payload: { name: string; description?: string; template_group_id?: string }) =>
      client.post<{ id: string; name: string }>('/portal/groups', payload).then((r) => r.data),
    onSuccess: (group) => {
      queryClient.invalidateQueries({ queryKey: ['groups'] })
      toast({ title: `${group.name} created`, body: 'Next: add people, then review its tools.' })
      navigate(`/groups/${group.id}?tab=members`)
    },
    onError: (err: unknown) => setNameError(refusalOf(err, 'The group was not created. Try again.')),
  })

  const handleSubmit = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError('Give the group a name')
      return
    }
    createMutation.mutate({
      name: trimmed,
      description: description.trim() || undefined,
      template_group_id: start === 'copy' && chosen ? chosen : undefined,
    })
  }

  return (
    <PageShell
      title="New group"
      subtitle="A group decides which agents, tools and connections its members can use."
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: 'New group' }]}
      narrow
    >
      <form
        className="form-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          handleSubmit()
        }}
      >
        <Field label="Name" error={nameError}>
          <TextInput
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value)
              setNameError(null)
            }}
            placeholder="e.g. engineering, contractors"
            autoFocus
          />
        </Field>
        <Field label="Description (only admins see this)">
          <TextInput value={description} onChange={(e) => setDescription(e.currentTarget.value)} placeholder="What is this group for?" />
        </Field>
        <div className="field">
          <span className="field-label">Start from</span>
          <RadioCards<Start>
            legend="Start from"
            value={start}
            onChange={setStart}
            options={[
              { value: 'copy', title: 'Copy an existing group (recommended)', description: 'Its tools, agents and settings, with nobody in it.' },
              { value: 'empty', title: 'Start empty', description: 'Members get nothing until you add tools.' },
            ]}
          />
        </div>
        {start === 'copy' && (
          <Field label="Group to copy">
            <Select value={chosen} onChange={(e) => setTemplateId(e.target.value)}>
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                  {group.is_default ? ' (what igni ships)' : ''}
                  {group.entry_count ? ` · ${group.entry_count} tools & agents` : ' · nothing in it'}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="form-actions">
          <Link className="button button--secondary" to="/groups">
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={createMutation.isPending}>
            Create group
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
