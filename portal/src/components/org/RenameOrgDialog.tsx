import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { OrgChanged } from '../../types'
import { Button } from '../../ui/Button'
import { Dialog } from '../../ui/Dialog'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'

export function RenameOrgDialog({
  orgId,
  currentName,
  onClose,
  returnFocusRef,
}: {
  orgId: string
  currentName: string
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLButtonElement | null>
}) {
  const [name, setName] = useState(currentName)
  const [problem, setProblem] = useState<string | null>(null)
  const queryClient = useQueryClient()

  const renameMutation = useMutation({
    mutationFn: (displayName: string) =>
      client.patch<OrgChanged>(`/portal/organizations/${orgId}`, { display_name: displayName }).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me'] })
      onClose()
    },
  })

  return (
    <Dialog
      title="Rename organisation"
      onClose={onClose}
      busy={renameMutation.isPending}
      returnFocusRef={returnFocusRef}
      onSubmit={() => {
        if (!name.trim()) return setProblem('Give it a name')
        if (name.trim() === currentName) return onClose()
        renameMutation.mutate(name.trim())
      }}
      footer={
        <>
          <Button onClick={onClose} disabled={renameMutation.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" busy={renameMutation.isPending}>
            Save
          </Button>
        </>
      }
    >
      <Field label="Organisation name" error={problem ?? (renameMutation.isError ? refusalOf(renameMutation.error) : undefined)}>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Acme Corp" />
      </Field>
    </Dialog>
  )
}
