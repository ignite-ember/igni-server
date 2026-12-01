import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import { useOrg } from '../../auth/useOrg'
import type { CreateOrgRequest, OrgChanged } from '../../types'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'

/** A super admin creates an organisation with the email domains that join it. */
export function CreateOrgDialog({
  onClose,
  returnFocusRef,
}: {
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const [name, setName] = useState('')
  const [domains, setDomains] = useState('')
  const [problem, setProblem] = useState<{ name?: string; domains?: string }>({})
  const queryClient = useQueryClient()
  const { switchOrg } = useOrg()
  const domainList = domains.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean)

  const createMutation = useMutation({
    mutationFn: (body: CreateOrgRequest) => client.post<OrgChanged>('/portal/organizations', body).then((r) => r.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['me'] })
      queryClient.invalidateQueries({ queryKey: ['deployment-organizations'] })
      switchOrg(data.id)
      onClose()
    },
  })

  return (
    <Dialog
      title="Create organisation"
      onClose={onClose}
      busy={createMutation.isPending}
      returnFocusRef={returnFocusRef}
      onSubmit={() => {
        const next = {
          name: name.trim() ? undefined : 'Give it a name',
          domains: domainList.length ? undefined : 'Add at least one domain, like acme.com',
        }
        setProblem(next)
        if (!next.name && !next.domains) createMutation.mutate({ display_name: name.trim(), domains: domainList })
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={createMutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={createMutation.isPending}>
            Create
          </Button>
        </>
      }
    >
      <Field label="Organisation name" error={problem.name}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Corp" />
      </Field>
      <Field
        label="Email domains"
        hint="People with an address on these domains join this organisation when they sign in. No two organisations share a domain."
        error={problem.domains}
      >
        <TextInput value={domains} onChange={(e) => setDomains(e.target.value)} placeholder="acme.com" />
      </Field>
      {createMutation.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(createMutation.error, 'The organisation was not created.')}
        </p>
      )}
    </Dialog>
  )
}
