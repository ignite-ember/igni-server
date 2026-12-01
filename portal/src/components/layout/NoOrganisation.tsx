import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { DeploymentOrg } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'
import { PageShell } from '../../ui/PageShell'
import { CreateOrgDialog } from '../org/CreateOrgDialog'

/**
 * The bootstrap account's way onto its company's domain: prove an
 * address there, and the account moves onto it — the old address is
 * gone — and joins the organisation that owns it.
 */
function CompanyAddress() {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const send = useMutation({
    mutationFn: (address: string) =>
      client.post<{ message: string }>('/portal/me/company-address/code', { email: address }).then((r) => r.data),
  })
  const confirm = useMutation({
    mutationFn: () => client.post('/portal/me/company-address', { email: email.trim(), code: code.trim() }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
  })

  const [missing, setMissing] = useState<'email' | 'code' | null>(null)

  return (
    <DetailSection title="Move onto your company address">
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!email.trim()) return setMissing('email')
          setMissing(null)
          send.mutate(email.trim())
        }}
      >
        <Field label="Your company address" error={missing === 'email' ? 'Enter your address at the company.' : undefined}>
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@acme.com" />
        </Field>
        <Button type="submit" busy={send.isPending}>
          Send code
        </Button>
      </form>
      {send.isSuccess && (
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!code.trim()) return setMissing('code')
            setMissing(null)
            confirm.mutate()
          }}
        >
          <Field label="Code" hint={send.data.message} error={missing === 'code' ? 'Enter the code from the email.' : undefined}>
            <TextInput value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" />
          </Field>
          <Button type="submit" variant="primary" busy={confirm.isPending}>
            Use this address
          </Button>
        </form>
      )}
      {(send.isError || confirm.isError) && <Banner title="Not changed">{refusalOf(send.error ?? confirm.error)}</Banner>}
    </DetailSection>
  )
}

/**
 * What an account in no organisation sees instead of an org-scoped page.
 *
 * Everybody else joins the organisation that owns their address's domain
 * as their account is made, so in practice this is the bootstrap
 * account: the install's first, made before any organisation owned a
 * domain. It creates the organisation, then either moves onto an address
 * on its domain or makes a colleague super admin and deletes itself.
 */
export function NoOrganisation({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [creating, setCreating] = useState(false)
  const createRef = useRef<HTMLButtonElement>(null)
  const orgs = useQuery({
    queryKey: ['deployment-organizations'],
    queryFn: () => client.get<DeploymentOrg[]>('/portal/deployment/organizations').then((r) => r.data),
    enabled: isSuperAdmin,
  })
  const anyOrganisation = (orgs.data ?? []).length > 0

  return (
    <PageShell
      title="You're not in an organisation yet"
      subtitle={
        !isSuperAdmin ? (
          'Ask an admin of your organisation to invite you, or a super admin to create one.'
        ) : !anyOrganisation ? (
          "Create your company's organisation and give it your email domains. Everybody who signs up with an address on them joins it."
        ) : (
          <>
            This account was made before the organisation existed. Move it onto your address at the company, or{' '}
            <Link className="text-link" to="/super-admins">
              make a colleague a super admin
            </Link>{' '}
            and delete this account.
          </>
        )
      }
      actions={
        isSuperAdmin &&
        !anyOrganisation &&
        orgs.isSuccess && (
          <Button ref={createRef} variant="primary" onClick={() => setCreating(true)}>
            Create organisation
          </Button>
        )
      }
    >
      {isSuperAdmin && anyOrganisation && <CompanyAddress />}
      {creating && <CreateOrgDialog onClose={() => setCreating(false)} returnFocusRef={createRef} />}
    </PageShell>
  )
}
