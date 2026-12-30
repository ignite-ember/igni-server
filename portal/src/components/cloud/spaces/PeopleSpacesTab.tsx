/**
 * Cloud workspaces › People's spaces: the further cloud spaces people made
 * for themselves, beside their own workspace. An admin sees whose each is,
 * its profile and its last use, and may erase one. A person's own
 * workspace and an app's spaces are not here.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../../../api/client'
import { refusalOf } from '../../../api/refusal'
import { useDocumentTitle } from '../../../hooks/useDocumentTitle'
import type { PersonSpace } from '../../../types'
import { Banner } from '../../../ui/Banner'
import { Button } from '../../../ui/Button'
import { ConfirmDialog } from '../../../ui/ConfirmDialog'
import { formatDay, formatRelative } from '../../../ui/dates'
import { Icon } from '../../../ui/Icon'
import { PageEmpty } from '../../../ui/PageEmpty'
import { PageShell, type PageFrame } from '../../../ui/PageShell'
import { Chip } from '../../../ui/Chip'
import { Table, type Column } from '../../../ui/Table'
import { useToast } from '../../../ui/useToast'

function ownerOf(space: PersonSpace): string {
  return space.owner.full_name || space.owner.email || space.owner.id
}

export function PeopleSpacesTab({ frame, orgId }: { frame: PageFrame; orgId: string }) {
  useDocumentTitle(frame.title)
  const queryClient = useQueryClient()
  const toast = useToast()
  const [erasing, setErasing] = useState<PersonSpace | null>(null)

  const spaces = useQuery({
    queryKey: ['people-spaces', orgId],
    queryFn: () => client.get<{ spaces: PersonSpace[] }>(`/portal/orgs/${orgId}/spaces`).then((r) => r.data.spaces),
    enabled: !!orgId,
  })
  const erase = useMutation({
    mutationFn: (space: PersonSpace) => client.delete(`/portal/orgs/${orgId}/spaces/${space.id}`),
    onSuccess: (_, space) => {
      void queryClient.invalidateQueries({ queryKey: ['people-spaces', orgId] })
      void queryClient.invalidateQueries({ queryKey: ['erasures', orgId] })
      setErasing(null)
      toast({
        title: 'Space deleted',
        body: space.legal_hold
          ? `Its data is kept until the hold on ${ownerOf(space)} is released.`
          : 'Its files and saved states are being deleted in the background.',
      })
    },
  })
  const close = () => {
    setErasing(null)
    erase.reset()
  }

  const columns: Column<PersonSpace>[] = [
    {
      key: 'space',
      header: 'Space',
      render: (space) => (
        <>
          <span className="cell-truncate">{space.name}</span>
          {!space.active && <Chip>Paused</Chip>}
          {space.legal_hold && <Chip tone="attention">On hold</Chip>}
        </>
      ),
    },
    {
      key: 'owner',
      header: 'Whose',
      width: '28%',
      render: (space) => (
        <>
          <span className="cell-truncate">{ownerOf(space)}</span>
          {space.owner.full_name && space.owner.email && <span className="cell-sub">{space.owner.email}</span>}
        </>
      ),
    },
    { key: 'profile', header: 'Profile', width: '18%', render: (space) => <span className="cell-truncate">{space.profile.name}</span> },
    {
      key: 'used',
      header: 'Last used',
      width: '18%',
      render: (space) => (space.last_used_at ? formatRelative(space.last_used_at) : <span className="muted">Not used yet</span>),
    },
    { key: 'made', header: 'Made', width: '14%', render: (space) => formatDay(space.created_at) },
    {
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '48px',
      actions: true,
      render: (space) => (
        <Button
          variant="icon"
          size="sm"
          label={`Delete ${space.name} of ${ownerOf(space)}`}
          icon={<Icon name="trash" />}
          onClick={() => setErasing(space)}
        />
      ),
    },
  ]

  return (
    <PageShell
      title={frame.title}
      tabs={frame.tabs}
      subtitle="Further cloud spaces people made for themselves, each on a profile their group offers. Everyone's own workspace is under Usage."
    >
      {spaces.isError && <Banner title="Could not load people's spaces">{refusalOf(spaces.error)}</Banner>}
      {spaces.data?.length === 0 && (
        <PageEmpty
          icon="grid"
          title="Nobody has made a space"
          hint="People can make their own once their group allows more than one. Set that per group under Assignments."
        />
      )}
      {!!spaces.data?.length && <Table label="People's spaces" columns={columns} rows={spaces.data} rowKey={(space) => space.id} />}

      {erasing && (
        <ConfirmDialog
          title={`Delete ${erasing.name}?`}
          consequence={
            erasing.legal_hold
              ? `${ownerOf(erasing)} can't use it again. They are on hold, so its data is kept until the hold is released, then deleted.`
              : `${ownerOf(erasing)} loses everything in it: chats, files and saved states. This cannot be undone. Their other spaces stay.`
          }
          confirmLabel="Delete space"
          danger
          busy={erase.isPending}
          error={erase.isError ? refusalOf(erase.error) : undefined}
          onCancel={close}
          onConfirm={() => erase.mutate(erasing)}
        />
      )}
    </PageShell>
  )
}
