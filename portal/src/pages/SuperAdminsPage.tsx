/**
 * Who manages this whole server. Super admins create organisations, make
 * other super admins, and change server-wide settings. Adding and removing
 * one both confirm; the last one cannot be removed.
 */

import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { SuperAdmin, UserMe } from '../types'
import { Avatar } from '../ui/Avatar'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Chip } from '../ui/Chip'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Dialog } from '../ui/Dialog'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { Table, type Column } from '../ui/Table'
import { useToast } from '../ui/useToast'

function nameOf(admin: SuperAdmin): string {
  return admin.full_name || admin.email || admin.user_id
}

export function SuperAdminsPage() {
  useDocumentTitle('Super admins')
  const queryClient = useQueryClient()
  const toast = useToast()
  const addRef = useRef<HTMLButtonElement>(null)
  const [adding, setAdding] = useState(false)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [confirmingAdd, setConfirmingAdd] = useState<string | null>(null)
  const [removing, setRemoving] = useState<SuperAdmin | null>(null)

  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const admins = useQuery({
    queryKey: ['super-admins'],
    queryFn: () => client.get<SuperAdmin[]>('/portal/super-admins').then((r) => r.data),
    enabled: me.data?.is_super_admin === true,
  })
  const make = useMutation({
    mutationFn: (address: string) => client.post<SuperAdmin>('/portal/super-admins', { email: address }),
    onSuccess: (_r, address) => {
      queryClient.invalidateQueries({ queryKey: ['super-admins'] })
      setConfirmingAdd(null)
      setAdding(false)
      setEmail('')
      toast({ title: `${address} is now a super admin` })
    },
    onError: (err, address) => {
      setConfirmingAdd(null)
      // An unknown address is a 404 from the server: say what to do about it.
      setEmailError(
        isAxiosError(err) && err.response?.status === 404
          ? `No account uses ${address}. Ask them to sign in once, then add them here.`
          : refusalOf(err),
      )
    },
  })
  const unmake = useMutation({
    mutationFn: (userId: string) => client.delete(`/portal/super-admins/${userId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['super-admins'] })
      setRemoving(null)
    },
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Super admins" serverScope>
        <PageEmpty title="Super admins only" hint="This page is for the people who manage this igni server." />
      </PageShell>
    )
  }

  const list = admins.data ?? []
  const onlyOne = list.length === 1

  const columns: Column<SuperAdmin>[] = [
    {
      key: 'who',
      header: 'Person',
      render: (a) => (
        <span className="person-cell">
          <Avatar name={nameOf(a)} size="sm" />
          <span>
            <span className="cell-truncate">
              {nameOf(a)} {a.user_id === me.data?.user_id && <Chip>You</Chip>}
            </span>
            {a.full_name && a.email && <span className="cell-sub">{a.email}</span>}
          </span>
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="ui-visually-hidden">Actions</span>,
      width: '110px',
      actions: true,
      render: (a) => (
        <Button
          size="sm"
          variant="danger"
          aria-label={`Remove ${a.email ?? a.user_id} as super admin`}
          title={onlyOne ? "The last super admin can't be removed" : undefined}
          disabled={onlyOne}
          onClick={() => setRemoving(a)}
        >
          Remove
        </Button>
      ),
    },
  ]

  return (
    <PageShell
      title="Super admins"
      subtitle="Super admins manage the whole igni server: every organisation, the licence and extensions. Organisation admins manage one organisation. Keep this to one or two people."
      serverScope
      actions={
        <Button ref={addRef} variant="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>
          Add super admin
        </Button>
      }
    >
      {unmake.isError && (
        <Banner title="Not removed" onDismiss={() => unmake.reset()}>
          {refusalOf(unmake.error)}
        </Banner>
      )}
      {admins.isError && <Banner title="Could not load super admins">{refusalOf(admins.error)}</Banner>}

      {list.length > 0 && <Table label="People who manage this server" columns={columns} rows={list} rowKey={(a) => a.user_id} />}
      {admins.data && list.length === 0 && (
        <PageEmpty
          title="Nobody is listed"
          hint="This happens on a demo server signed in without an account (the auth bypass): its user is treated as a super admin but has no account row."
        />
      )}

      {adding && (
        <Dialog
          title="Add super admin"
          onClose={() => setAdding(false)}
          returnFocusRef={addRef}
          onSubmit={() => {
            const address = email.trim()
            if (!address) return setEmailError('Enter their email address')
            setEmailError(null)
            setConfirmingAdd(address)
          }}
          footer={
            <>
              <Button onClick={() => setAdding(false)}>Cancel</Button>
              <Button type="submit" variant="primary">
                Add
              </Button>
            </>
          }
        >
          <Field label="Email" hint="They need an igni account first." error={emailError}>
            <TextInput type="email" value={email} placeholder="name@company.com" onChange={(e) => setEmail(e.target.value)} />
          </Field>
        </Dialog>
      )}

      {confirmingAdd && (
        <ConfirmDialog
          title={`Give ${confirmingAdd} full control of this server?`}
          consequence="They will manage every organisation, the licence and extensions, and can add or remove super admins."
          confirmLabel="Make super admin"
          danger
          busy={make.isPending}
          onCancel={() => setConfirmingAdd(null)}
          onConfirm={() => make.mutate(confirmingAdd)}
        />
      )}

      {removing && (
        <ConfirmDialog
          title={`Remove ${nameOf(removing)} as super admin?`}
          consequence="They keep their organisation role."
          confirmLabel="Remove"
          danger
          busy={unmake.isPending}
          onCancel={() => setRemoving(null)}
          onConfirm={() => unmake.mutate(removing.user_id)}
        />
      )}
    </PageShell>
  )
}
