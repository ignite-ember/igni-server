import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgGroup, OrgGroupDetail } from '../../types'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'

/**
 * Copy a group: its entries, its extensions and its settings, under a new
 * name, and nobody in it, because each person is in exactly one group and
 * stays where they are. Copying the read-only Default group is how to get
 * an editable version.
 */
export function CopyGroupDialog({
  group,
  returnFocusRef,
  onClose,
  onCopied,
}: {
  group: OrgGroupDetail
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
  onClose: () => void
  onCopied: (copy: OrgGroup) => void
}) {
  const [name, setName] = useState(`${group.name} (copy)`)
  const [error, setError] = useState<string | null>(null)

  const copyMutation = useMutation({
    mutationFn: (copyName: string) =>
      client.post<OrgGroup>(`/portal/groups/${group.id}/copy`, { name: copyName }).then((r) => r.data),
    onSuccess: onCopied,
  })

  const submit = () => {
    if (copyMutation.isPending) return
    if (!name.trim()) {
      setError('Give the copy a name')
      return
    }
    setError(null)
    copyMutation.mutate(name.trim())
  }

  return (
    <Dialog
      title={`Copy ${group.name}`}
      onClose={onClose}
      busy={copyMutation.isPending}
      returnFocusRef={returnFocusRef as React.RefObject<HTMLElement>}
      onSubmit={submit}
      footer={
        <>
          <Button onClick={onClose} disabled={copyMutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={copyMutation.isPending}>
            Copy
          </Button>
        </>
      }
    >
      <p className="small muted" style={{ margin: 0 }}>
        The new group gets everything <strong>{group.name}</strong> gives its people: its tools and agents, extensions,
        model and branding. Nobody is moved into it.
      </p>
      <Field label="Name" error={error}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </Field>
      {copyMutation.isError && (
        <p className="ui-error" role="alert">
          {refusalOf(copyMutation.error, 'The group was not copied.')}
        </p>
      )}
    </Dialog>
  )
}
