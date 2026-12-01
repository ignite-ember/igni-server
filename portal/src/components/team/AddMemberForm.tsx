import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { CreatedAccount, InvitedMember, TeamRole } from '../../types'
import { Button } from '../../ui/Button'
import { Field } from '../../ui/Field'
import { Select, TextInput } from '../../ui/inputs'
import { RadioCards } from '../../ui/RadioCards'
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
 * The form for adding somebody to the team (in the Team page's dialog).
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
  onCancel,
}: {
  onSuccess: (msg: string) => void
  onCreated: (account: CreatedAccount) => void
  onError: (msg: string) => void
  onCancel?: () => void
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
    <form
      className="form-stack"
      noValidate
      aria-label="Add team member"
      onSubmit={(e) => {
        e.preventDefault()
        handleSubmit()
      }}
    >
      {unsent && <UnsentInvite invite={unsent} onDismiss={() => setUnsent(null)} />}
      <Field label="Email address" error={emailError}>
        <TextInput
          type="email"
          placeholder="colleague@company.com"
          value={email}
          autoComplete="off"
          onChange={(e) => {
            setEmail(e.target.value)
            if (emailError) setEmailError(null)
          }}
        />
      </Field>
      <div className="form-row">
        <Field label="Role" hint="Admins manage people, groups, models and settings. Members use igni.">
          <Select value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
            {ADD_ROLES.map((option) => (
              <option key={option} value={option}>
                {roleLabel(option)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Display name">
          <TextInput
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder={access === 'invite' ? 'Set when they sign up' : 'Optional'}
            disabled={access === 'invite'}
          />
        </Field>
      </div>
      <div className="field">
        <span className="field-label">How they get in</span>
        <RadioCards<Access>
          legend="How they get in"
          value={access}
          onChange={setAccess}
          options={[
            {
              value: 'invite',
              label: 'Email an invite',
              title: 'Email an invite',
              description: 'They sign up with a code sent to this address and choose their password.',
            },
            {
              value: 'password',
              label: 'Set a temporary password',
              title: 'Set a temporary password',
              description: 'The account is created now. You pass the password on; they choose their own at first sign-in.',
            },
          ]}
        />
      </div>
      <div className="form-actions">
        {onCancel && (
          <Button onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" busy={pending}>
          {access === 'invite' ? 'Send invite' : 'Create account'}
        </Button>
      </div>
    </form>
  )
}
