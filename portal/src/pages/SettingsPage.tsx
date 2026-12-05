/** Your account: who you are, how you sign in, how the portal looks, and signing out everywhere, as rows that save themselves. */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useAuth } from '../auth/useAuth'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { ApiKey, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { ConfirmDialog } from '../ui/ConfirmDialog'
import { DetailSection } from '../ui/DetailSection'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/inputs'
import { HeaderTabs, type HeaderTab } from '../ui/HeaderTabs'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SettingRow } from '../ui/SettingRow'
import type { ThemePreference } from '../ui/themePreference'
import { useSavedFlash } from '../ui/useSavedFlash'
import { useTabParam } from '../ui/useTabParam'
import { useThemePreference } from '../ui/useThemePreference'
import { ApiKeysPage } from './ApiKeysPage'

const PROVIDERS: Record<string, string> = { google: 'Google', oidc: 'your organisation’s single sign-on', scim: 'your organisation’s directory' }

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/** Your name (saved on leaving the field or on Enter), your email, and how you sign in. */
export function ProfileForm({ user }: { user: UserMe }) {
  const queryClient = useQueryClient()
  const [fullName, setFullName] = useState(user.full_name ?? '')
  const [committed, setCommitted] = useState(user.full_name ?? '')
  const [saved, flash] = useSavedFlash()

  const updateMutation = useMutation({
    mutationFn: (data: { full_name: string }) => client.patch<UserMe>('/portal/me', data).then((r) => r.data),
    onSuccess: (_data, sent) => {
      setCommitted(sent.full_name)
      queryClient.invalidateQueries({ queryKey: ['me'] })
      flash()
    },
  })

  const commit = () => {
    if (fullName === committed || updateMutation.isPending) return
    updateMutation.mutate({ full_name: fullName })
  }
  const provider = user.auth_provider && user.auth_provider !== 'email' ? PROVIDERS[user.auth_provider] : null

  return (
    <DetailSection title="Profile">
      <SettingRow
        label="Full name"
        hint="How you appear to your team."
        saved={saved}
        error={updateMutation.isError ? refusalOf(updateMutation.error, 'Failed to update your name. Try again.') : undefined}
        control={
          <TextInput
            aria-label="Full name"
            value={fullName}
            placeholder="Your name"
            style={{ width: 220 }}
            onChange={(e) => setFullName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
            }}
          />
        }
      />
      {/* Read-only text, not a disabled field: a disabled one dims its guidance below AA contrast. */}
      <SettingRow
        label="Email"
        hint="Ask a server admin to change your email."
        control={
          <span className="small muted" style={{ display: 'inline-flex', gap: 'var(--space-3)', alignItems: 'center' }}>
            <Icon name="lock" size={12} />
            {user.email ?? '—'}
          </span>
        }
      />
      {provider && (
        <SettingRow
          label="Sign-in method"
          hint="Your password is held there, not here."
          control={<span className="small muted">Signed in with {provider}</span>}
        />
      )}
    </DetailSection>
  )
}

/** System, Light or Dark, applied and kept at once. */
export function AppearanceSection() {
  const { preference, setPreference } = useThemePreference()
  const [saved, flash] = useSavedFlash()
  return (
    <DetailSection title="Appearance">
      <SettingRow
        label="Theme"
        hint="System follows your computer. Kept in this browser."
        saved={saved}
        control={
          <div className="segmented" role="group" aria-label="Theme">
            {THEMES.map((t) => (
              <button
                key={t.value}
                type="button"
                aria-pressed={preference === t.value}
                onClick={() => {
                  if (t.value === preference) return
                  setPreference(t.value)
                  flash()
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        }
      />
    </DetailSection>
  )
}

/**
 * "I have lost my laptop" without needing an administrator. Withdraws every
 * token this person holds by moving a watermark, so there is no device list
 * to show. It signs the caller out too, so a 200 is followed by `logout()`.
 */
export function SessionsSection() {
  const { logout } = useAuth()
  const [confirming, setConfirming] = useState(false)

  const revokeMutation = useMutation({
    mutationFn: () => client.post('/portal/me/revoke-sessions'),
    onSuccess: () => logout(),
  })

  return (
    <DetailSection title="Sessions">
      <SettingRow
        label="Sign out everywhere"
        hint="Lost a laptop? This signs you out of every browser, the CLI and paired editors, on the next request each makes. You can sign back in right away."
        control={
          <Button variant="danger" onClick={() => setConfirming(true)} busy={revokeMutation.isPending}>
            Sign out everywhere
          </Button>
        }
      />
      {revokeMutation.isError && <Banner title="Could not withdraw your sessions. Please try again." />}
      {confirming && (
        <ConfirmDialog
          title="Sign out of every device?"
          consequence="Every browser, the command line and every paired editor signed in as you stop working on their next request. You will be signed out here as well and will need to sign in again. Your account, your organisations and your linked accounts are untouched."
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

const ACCOUNT_TABS = ['account', 'keys', 'everyone'] as const
type AccountTab = (typeof ACCOUNT_TABS)[number]

/** Your account: who you are and your sessions, your API keys, and (for an admin) everyone's keys. */
export function SettingsPage() {
  useDocumentTitle('Your account')
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
  })
  const isAdmin = meQuery.data?.role === 'admin'
  const [tab, setTab] = useTabParam<AccountTab>(isAdmin || !meQuery.data ? ACCOUNT_TABS : ['account', 'keys'], 'account')
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => client.get<{ keys: ApiKey[] }>('/portal/api-keys').then((r) => r.data.keys),
    enabled: !!meQuery.data,
  })
  const all = keys.data ?? []
  const mine = all.filter((k) => k.user_id === meQuery.data?.user_id).length
  const items: HeaderTab<AccountTab>[] = [
    { value: 'account', label: 'Account' },
    { value: 'keys', label: 'API keys', count: keys.data ? mine : undefined },
    ...(isAdmin ? [{ value: 'everyone' as const, label: "Everyone's keys", count: keys.data ? all.length : undefined }] : []),
  ]
  const frame = { title: 'Your account', tabs: meQuery.data && <HeaderTabs label="Your account" value={tab} onChange={setTab} tabs={items} /> }

  if (meQuery.data && tab === 'keys') return <ApiKeysPage frame={frame} />
  if (meQuery.data && tab === 'everyone') return <ApiKeysPage frame={frame} whose="everyone" />

  return (
    <PageShell
      title={frame.title}
      tabs={frame.tabs}
      subtitle="Your name, how you sign in, how the portal looks, your secrets and your sessions. Changes save as you make them."
    >
      {meQuery.isLoading && <PageLoading />}
      {!meQuery.isLoading && !meQuery.data && <Banner title="Failed to load profile" />}
      {meQuery.data && (
        <>
          <ProfileForm user={meQuery.data} />
          <AppearanceSection />
          <SecretsSection
            path="/portal/me/secrets"
            pagesAt="/settings/secrets"
            title="My secrets"
            who="Only your own cloud igni's agents get these, as environment variables in their shell commands. They override group secrets of the same name."
          />
          <SessionsSection />
        </>
      )}
    </PageShell>
  )
}
