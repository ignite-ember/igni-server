/**
 * Server › Super admins › Add super admin: an address that already has an
 * igni account. Making someone one asks first, since it hands over the
 * whole server, then goes back to Super admins.
 */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isAxiosError } from 'axios'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { SuperAdmin } from '../types'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { Field } from '../ui/Field'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

const CRUMBS = [{ label: 'Super admins', to: '/super-admins' }, { label: 'Add super admin' }]

export function AddSuperAdminPage() {
  useDocumentTitle('Add super admin')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const me = useMe()
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const back = () => navigate('/super-admins')

  const make = useMutation({
    mutationFn: (address: string) => client.post<SuperAdmin>('/portal/super-admins', { email: address }),
    onSuccess: (_r, address) => {
      void queryClient.invalidateQueries({ queryKey: ['super-admins'] })
      toast({ title: `${address} is now a super admin` })
      navigate('/super-admins')
    },
    onError: (err, address) => {
      setConfirming(null)
      // An unknown address is a 404 from the server: say what to do about it.
      setError(
        isAxiosError(err) && err.response?.status === 404
          ? `No account uses ${address}. Ask them to sign in once, then add them here.`
          : refusalOf(err, 'They were not made a super admin. Try again.'),
      )
    },
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Add super admin" crumbs={CRUMBS} onEscape={back}>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who manage this igni server." />
      </PageShell>
    )
  }

  return (
    <PageShell
      title="Add super admin"
      subtitle="They will run the whole server: every organisation, the licence and extensions. Keep this to one or two people."
      crumbs={CRUMBS}
      onEscape={back}
    >
      <form
        className="form-stack"
        noValidate
        aria-label="Add super admin"
        onSubmit={(e) => {
          e.preventDefault()
          const address = email.trim()
          if (!address) return setError('Enter their email address')
          setError(null)
          setConfirming(address)
        }}
      >
        <Field label="Email" hint="They need an igni account first: ask them to sign in once." error={error}>
          <TextInput
            type="email"
            value={email}
            placeholder="name@company.com"
            autoComplete="off"
            autoFocus
            onChange={(e) => {
              setEmail(e.target.value)
              setError(null)
            }}
          />
        </Field>
        <div className="form-actions">
          <Link className="button button--secondary" to="/super-admins">
            Cancel
          </Link>
          <Button type="submit" variant="primary">
            Add super admin
          </Button>
        </div>
      </form>

      {confirming && (
        <ConfirmDialog
          title={`Give ${confirming} full control of this server?`}
          consequence="They will manage every organisation, the licence and extensions, and can add or remove super admins."
          confirmLabel="Make super admin"
          danger
          busy={make.isPending}
          onCancel={() => setConfirming(null)}
          onConfirm={() => make.mutate(confirming)}
        />
      )}
    </PageShell>
  )
}
