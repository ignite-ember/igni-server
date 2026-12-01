/** Your account: your name, your email, how you sign in, and signing out everywhere. */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { useAuth } from '../auth/useAuth'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/inputs'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SavedTick } from '../ui/SavedTick'
import { useSavedFlash } from '../ui/useSavedFlash'

const PROVIDERS: Record<string, string> = { google: 'Google', oidc: 'your organisation’s single sign-on', scim: 'your organisation’s directory' }

export function ProfileForm({ user }: { user: UserMe }) {
  const queryClient = useQueryClient()
  const [fullName, setFullName] = useState(user.full_name ?? '')
  const [saved, flash] = useSavedFlash(3000)

  const updateMutation = useMutation({
    mutationFn: (data: { full_name: string }) => client.patch<UserMe>('/portal/me', data).then((r) => r.data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['me'] })
      flash()
    },
  })

  const dirty = fullName !== (user.full_name ?? '')
  const provider = user.auth_provider && user.auth_provider !== 'email' ? PROVIDERS[user.auth_provider] : null

  return (
    <>
      <DetailSection title="Profile">
        <form
          className="form-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (dirty) updateMutation.mutate({ full_name: fullName })
          }}
        >
          <Field label="Full name">
            <TextInput value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Your name" />
          </Field>
          <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
            {dirty && (
              <Button type="submit" variant="primary" busy={updateMutation.isPending}>
                Save changes
              </Button>
            )}
            <SavedTick shown={saved} />
          </div>
          {updateMutation.isError && <Banner title="Failed to update profile. Please try again." />}
        </form>
      </DetailSection>

      <DetailSection title="Email">
        {/* Read-only, not disabled: a disabled field dims the guidance beside it below AA contrast (F137). */}
        <Field label="Email" hint="Ask a server admin to change your email.">
          <TextInput type="email" value={user.email ?? ''} readOnly aria-readonly="true" />
        </Field>
      </DetailSection>

      {provider && (
        <DetailSection title="Sign-in method">
          <p className="small muted" style={{ margin: 0, display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Icon name="lock" /> Signed in with {provider}.
          </p>
        </DetailSection>
      )}
    </>
  )
}

/**
 * DEC-10/B5. "I have lost my laptop" without needing an administrator.
 *
 * Withdraws every token this person holds by moving a watermark, so there
 * is no device list to show (the design keeps none). It signs the caller
 * out too, so a 200 is followed by `logout()`.
 */
export function SessionsSection() {
  const { logout } = useAuth()
  const [confirming, setConfirming] = useState(false)

  const revokeMutation = useMutation({
    mutationFn: () => client.post('/portal/me/revoke-sessions'),
    onSuccess: () => logout(),
  })

  return (
    <DetailSection
      title="Sign out everywhere"
      description="Lost a laptop? This signs you out of every browser, the CLI and paired editors, on the next request each makes. You can sign back in right away."
    >
      <div>
        <Button variant="danger" onClick={() => setConfirming(true)} busy={revokeMutation.isPending}>
          Sign out everywhere
        </Button>
      </div>
      {revokeMutation.isError && <Banner title="Could not withdraw your sessions. Please try again." />}
      {confirming && (
        <ConfirmDialog
          title="Sign out of every device?"
          consequence="You will be signed out here as well and will need to sign in again. Your account, your organisations and your linked accounts are untouched."
          confirmLabel="Sign out everywhere"
          danger
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            revokeMutation.mutate()
          }}
        />
      )}
    </DetailSection>
  )
}

export function SettingsPage() {
  useDocumentTitle('Your account')
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
  })

  return (
    <PageShell title="Your account" subtitle="Your name, how you sign in, and your sessions." narrow>
      {meQuery.isLoading && <PageLoading />}
      {!meQuery.isLoading && !meQuery.data && <Banner title="Failed to load profile" />}
      {meQuery.data && (
        <>
          <ProfileForm user={meQuery.data} />
          <SessionsSection />
        </>
      )}
    </PageShell>
  )
}
