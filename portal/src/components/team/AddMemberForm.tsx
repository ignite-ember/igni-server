import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ActionList,
  ActionMenu,
  Button,
  FormControl,
  Heading,
  Radio,
  RadioGroup,
  Stack,
  TextInput,
} from '@primer/react'
import { KeyIcon, PersonAddIcon } from '@primer/octicons-react'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { CreatedAccount, InvitedMember, TeamRole } from '../../types'
import { roleLabel } from './roles'
import { UnsentInvite } from './UnsentInvite'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The default first: most people added are members. */
const ADD_ROLES: readonly TeamRole[] = ['member', 'admin']

/**
 * How the person gets in: an invite they claim by signing up with a code,
 * or an account made now with a temporary password the admin passes on.
 */
type Access = 'invite' | 'password'

/** Why `email` cannot be sent, or null when it can. */
function emailProblem(email: string): string | null {
  if (!email) return 'Email is required'
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address'
  return null
}

/**
 * The one card for adding somebody to the team.
 *
 * "Email an invite" is the default: the portal cannot tell beforehand
 * whether this deployment sends mail, and an invite still works without
 * it — the response carries the link to pass on. "Set a temporary
 * password" creates the account at once; `onCreated` gets the answer,
 * temporary password included, which is shown once.
 */
export function AddMemberForm({
  onSuccess,
  onCreated,
  onError,
}: {
  onSuccess: (msg: string) => void
  onCreated: (account: CreatedAccount) => void
  onError: (msg: string) => void
}) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [fullName, setFullName] = useState('')
  const [role, setRole] = useState<TeamRole>('member')
  const [access, setAccess] = useState<Access>('invite')
  const [emailError, setEmailError] = useState<string | null>(null)
  const [unsent, setUnsent] = useState<InvitedMember | null>(null)

  const added = () => {
    queryClient.invalidateQueries({ queryKey: ['team-members'] })
    setEmail('')
    setFullName('')
    setEmailError(null)
  }

  const inviteMutation = useMutation({
    mutationFn: (payload: { email: string; role: TeamRole }) =>
      client.post<InvitedMember>('/portal/team/invite', payload).then((r) => r.data),
    onSuccess: (invited) => {
      added()
      // The membership was created either way — only the notification
      // differs. Saying "invite sent" when nothing was sent is the
      // failure this replaces.
      if (invited.emailed) {
        setUnsent(null)
        onSuccess(`Invite sent to ${invited.email}.`)
      } else {
        setUnsent(invited)
      }
    },
    onError: (err: unknown) => onError(refusalOf(err, 'Failed to send invite.')),
  })

  const createMutation = useMutation({
    mutationFn: (payload: { email: string; full_name: string | null; role: TeamRole }) =>
      client.post<CreatedAccount>('/portal/team/accounts', payload).then((r) => r.data),
    onSuccess: (account) => {
      added()
      setUnsent(null)
      onCreated(account)
    },
    onError: (err: unknown) => onError(refusalOf(err, 'Failed to create the account.')),
  })

  const pending = inviteMutation.isPending || createMutation.isPending

  const handleSubmit = () => {
    const trimmed = email.trim()
    const problem = emailProblem(trimmed)
    setEmailError(problem)
    if (problem) return
    if (access === 'invite') inviteMutation.mutate({ email: trimmed, role })
    else createMutation.mutate({ email: trimmed, full_name: fullName.trim() || null, role })
  }

  return (
    <Stack className="invite-card" padding="normal" gap="normal">
      <Heading as="h2" variant="small">
        Add team member
      </Heading>
      {unsent && <UnsentInvite invite={unsent} onDismiss={() => setUnsent(null)} />}
      <Stack direction="horizontal" gap="normal" align="end" wrap="wrap">
        <FormControl className="invite-email-field" required>
          <FormControl.Label>Email address</FormControl.Label>
          <TextInput
            type="email"
            placeholder="colleague@company.com"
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
        <FormControl disabled={access === 'invite'}>
          <FormControl.Label>Display name</FormControl.Label>
          <TextInput
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={access === 'invite' ? 'Set when they sign up' : 'Optional'}
            contrast
          />
        </FormControl>
        <FormControl>
          <FormControl.Label>Role</FormControl.Label>
          <ActionMenu>
            <ActionMenu.Button>{roleLabel(role)}</ActionMenu.Button>
            <ActionMenu.Overlay>
              <ActionList selectionVariant="single">
                {ADD_ROLES.map((option) => (
                  <ActionList.Item key={option} selected={role === option} onSelect={() => setRole(option)}>
                    {roleLabel(option)}
                  </ActionList.Item>
                ))}
              </ActionList>
            </ActionMenu.Overlay>
          </ActionMenu>
        </FormControl>
      </Stack>
      <RadioGroup name="access" onChange={(value) => setAccess(value === 'password' ? 'password' : 'invite')}>
        <RadioGroup.Label>How they get in</RadioGroup.Label>
        <FormControl>
          <Radio value="invite" checked={access === 'invite'} />
          <FormControl.Label>Email an invite</FormControl.Label>
          <FormControl.Caption>They sign up with a code sent to this address and choose their password.</FormControl.Caption>
        </FormControl>
        <FormControl>
          <Radio value="password" checked={access === 'password'} />
          <FormControl.Label>Set a temporary password</FormControl.Label>
          <FormControl.Caption>
            The account is created now. You pass the password on; they choose their own at first sign-in.
          </FormControl.Caption>
        </FormControl>
      </RadioGroup>
      <Stack direction="horizontal">
        <Button
          variant="primary"
          leadingVisual={access === 'invite' ? PersonAddIcon : KeyIcon}
          onClick={handleSubmit}
          loading={pending}
          disabled={pending}
        >
          {access === 'invite' ? 'Send invite' : 'Create account'}
        </Button>
      </Stack>
    </Stack>
  )
}
