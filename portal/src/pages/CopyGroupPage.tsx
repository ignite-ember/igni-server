/**
 * Groups › a group › Copy: its entries, extensions and settings under a new
 * name, with nobody in it, because each person is in exactly one group and
 * stays where they are. Copying the read-only Default group is how to get an
 * editable version. The copy opens on its own page.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { OrgGroup, OrgGroupDetail } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

/** The form, once the group is known: its name is where the copy's starts. */
function CopyForm({ group, back }: { group: OrgGroupDetail; back: string }) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState(`${group.name} (copy)`)
  const [error, setError] = useState<string | null>(null)

  const copy = useMutation({
    mutationFn: (copyName: string) => client.post<OrgGroup>(`/portal/groups/${group.id}/copy`, { name: copyName }).then((r) => r.data),
    onSuccess: (made) => {
      void queryClient.invalidateQueries({ queryKey: ['groups'] })
      toast({ title: `${made.name} created`, body: `It gives what ${group.name} gives. Nobody is in it yet: move people here from its People tab.` })
      navigate(`/groups/${made.id}`)
    },
    onError: (err: unknown) => setError(refusalOf(err, 'The group was not copied. Try again.')),
  })

  return (
    <form
      className="form-stack"
      noValidate
      aria-label={`Copy ${group.name}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (copy.isPending) return
        if (!name.trim()) return setError('Give the copy a name')
        setError(null)
        copy.mutate(name.trim())
      }}
    >
      <Field label="Name of the copy" error={error}>
        <TextInput
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            setError(null)
          }}
          autoFocus
        />
      </Field>
      <div className="form-actions">
        <Link className="button button--secondary" to={back}>
          Cancel
        </Link>
        <Button type="submit" variant="primary" busy={copy.isPending}>
          Copy group
        </Button>
      </div>
    </form>
  )
}

export function CopyGroupPage() {
  const { id: groupId = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const me = useMe()
  const group = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
  })
  const name = group.data?.name ?? 'Group'
  const title = `Copy ${name}`
  useDocumentTitle(title)
  const back = `/groups/${groupId}`
  const shell = (children: React.ReactNode) => (
    <PageShell
      title={group.data ? title : 'Copy group'}
      subtitle={`The new group gets everything ${group.data?.name ?? 'this group'} gives its people: its tools and agents, extensions, model and branding. Nobody is moved into it.`}
      crumbs={[{ label: 'Groups', to: '/groups' }, { label: name, to: back }, { label: 'Copy' }]}
      onEscape={() => navigate(back)}
    >
      {children}
    </PageShell>
  )

  if (me.data && me.data.role !== 'admin') {
    return shell(<PageEmpty icon="lock" title="Organisation admins only" hint="An admin of the organisation copies groups." />)
  }
  if (group.isError) return shell(<Banner title="This group may have been deleted.">There is no group with this address in the organisation.</Banner>)
  if (!group.data) return shell(<PageLoading label="Loading the group…" />)
  return shell(<CopyForm group={group.data} back={back} />)
}
