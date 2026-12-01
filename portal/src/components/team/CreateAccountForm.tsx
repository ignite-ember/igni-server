import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ActionList, ActionMenu, Button, FormControl, Heading, Stack, Text, TextInput } from '@primer/react'
import { KeyIcon } from '@primer/octicons-react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { CreatedAccount, TeamRole } from '../../types'
import { roleLabel } from './roles'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const ACCOUNT_ROLES: readonly TeamRole[] = ['member', 'admin']

interface CreateAccountRequest {
  email: string
  full_name: string | null
  role: TeamRole
}

/**
 * Create an account for somebody, with a temporary password.
 *
 * For a deployment where people cannot receive a sign-up code: the admin
 * vouches for the address and passes the password on. `onCreated` gets
 * the answer, temporary password included, which is shown once.
 */
export function CreateAccountForm({
  onCreated,
  onError,
}: {
  onCreated: (account: CreatedAccount) => void
  onError: (msg: string) => void
}) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<TeamRole>('member')
  const [emailError, setEmailError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: (payload: CreateAccountRequest) =>
      client.post<CreatedAccount>('/portal/team/accounts', payload).then((r) => r.data),
    onSuccess: (account) => {
      queryClient.invalidateQueries({ queryKey: ['team-members'] })
      setEmail('')
      setFullName('')
      setEmailError(null)
      onCreated(account)
    },
    onError: (err: unknown) => onError(refusalOf(err, 'Failed to create the account.')),
  })

  const handleCreate = () => {
    const trimmed = email.trim()
    const problem = !trimmed ? 'Email is required' : EMAIL_PATTERN.test(trimmed) ? null : 'Enter a valid email address'
    setEmailError(problem)
    if (problem) return
    create.mutate({ email: trimmed, full_name: fullName.trim() || null, role })
  }

  return (
    <Stack className="invite-card" padding="normal" gap="normal">
      <Stack gap="condensed">
        <Heading as="h2" variant="small">
          Create account
        </Heading>
        <Text size="small" className="team-muted">
          For people who cannot receive a sign-up email. You pass the temporary password on; they choose their own
          at first sign-in.
        </Text>
      </Stack>
      <Stack direction="horizontal" gap="normal" align="end" wrap="wrap">
        <FormControl className="invite-email-field" required>
          <FormControl.Label>Email address</FormControl.Label>
          <TextInput
            type="email"
            placeholder="person@company.com"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              if (emailError) setEmailError(null)
            }}
            validationStatus={emailError ? 'error' : undefined}
            contrast
          />
          {emailError && <FormControl.Validation variant="error">{emailError}</FormControl.Validation>}
        </FormControl>
        <FormControl>
          <FormControl.Label>Display name</FormControl.Label>
          <TextInput value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Optional" contrast />
        </FormControl>
        <FormControl>
          <FormControl.Label>Role</FormControl.Label>
          <ActionMenu>
            <ActionMenu.Button aria-label={`Account role: ${roleLabel(role)}`}>{roleLabel(role)}</ActionMenu.Button>
            <ActionMenu.Overlay>
              <ActionList selectionVariant="single">
                {ACCOUNT_ROLES.map((option) => (
                  <ActionList.Item key={option} selected={role === option} onSelect={() => setRole(option)}>
                    {roleLabel(option)}
                  </ActionList.Item>
                ))}
              </ActionList>
            </ActionMenu.Overlay>
          </ActionMenu>
        </FormControl>
        <Button
          variant="primary"
          leadingVisual={KeyIcon}
          onClick={handleCreate}
          loading={create.isPending}
          disabled={create.isPending}
        >
          Create account
        </Button>
      </Stack>
    </Stack>
  )
}
