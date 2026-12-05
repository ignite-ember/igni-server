/**
 * Team › Add people: one row per person (their address, a role each and, for
 * an account made now, a display name), and how they all get in: an emailed
 * invite they claim, or an account with a temporary password the admin
 * passes on. Everyone added lands back on Team, named in a toast; a
 * temporary password, or an invite link no email carried, is shown there
 * once. Anyone the server refuses stays here with the reason at their
 * address, and whoever was added before them is shown here instead.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { type AddedPerson, ADDED_PEOPLE, addedToast } from '../components/team/addedPeople'
import { roleLabel } from '../components/team/roles'
import { TemporaryPasswordNotice } from '../components/team/TemporaryPasswordNotice'
import { UnsentInvite } from '../components/team/UnsentInvite'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { handOff } from '../lib/handoff'
import type { CreatedAccount, InvitedMember, TeamRole } from '../types'
import { Button } from '../ui/Button'
import { Icon } from '../ui/Icon'
import { Select, TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { RadioCards } from '../ui/RadioCards'
import { useToast } from '../ui/useToast'
import './TeamPage.css'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** The default first: most people added are members. */
const ADD_ROLES: readonly TeamRole[] = ['member', 'admin']

/** How they get in: an invite they claim by signing up, or an account made now with a temporary password. */
type Access = 'invite' | 'password'

interface Row {
  key: number
  email: string
  name: string
  role: TeamRole
  error: string | null
}

const CRUMBS = [{ label: 'Team', to: '/team' }, { label: 'Add people' }]

/** Why `email` cannot be sent, or null when it can. */
function emailProblem(email: string, earlier: readonly string[]): string | null {
  if (!email) return 'Email is required'
  if (!EMAIL_PATTERN.test(email)) return 'Enter a valid email address'
  if (earlier.includes(email.toLowerCase())) return 'This address is already in the list above'
  return null
}

export function AddPeoplePage() {
  useDocumentTitle('Add people')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const me = useMe()
  const nextKey = useRef(1)
  const [rows, setRows] = useState<Row[]>([{ key: 0, email: '', name: '', role: 'member', error: null }])
  const [access, setAccess] = useState<Access>('invite')
  // Whoever was added by a submission that did not add everyone: shown here, since this page stays.
  const [added, setAdded] = useState<AddedPerson[]>([])
  const emailRefs = useRef(new Map<number, HTMLInputElement>())
  // The row just added, whose address takes focus once it is in the page.
  const [fresh, setFresh] = useState<number | null>(null)
  useEffect(() => {
    if (fresh !== null) emailRefs.current.get(fresh)?.focus()
  }, [fresh])
  const back = () => navigate('/team')

  const change = (key: number, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  const addRow = () => {
    const key = nextKey.current++
    setRows((all) => [...all, { key, email: '', name: '', role: 'member', error: null }])
    setFresh(key)
  }
  const removeRow = (key: number) => setRows((all) => all.filter((r) => r.key !== key))

  const add = useMutation({
    mutationFn: async (people: Row[]) => {
      const done: AddedPerson[] = []
      const refused = new Map<number, string>()
      // One at a time, in the order they were written, so each refusal is about one person.
      for (const person of people) {
        const email = person.email.trim()
        try {
          if (access === 'invite') {
            const invite = (await client.post<InvitedMember>('/portal/team/invite', { email, role: person.role })).data
            done.push({ kind: 'invited', invite })
          } else {
            const body = { email, full_name: person.name.trim() || null, role: person.role }
            const account = (await client.post<CreatedAccount>('/portal/team/accounts', body)).data
            done.push({ kind: 'created', account })
          }
        } catch (err) {
          refused.set(person.key, refusalOf(err, access === 'invite' ? 'The invite was not sent.' : 'The account was not created.'))
        }
      }
      return { done, refused }
    },
    onSuccess: ({ done, refused }) => {
      if (done.length > 0) {
        void queryClient.invalidateQueries({ queryKey: ['team-members'] })
        toast(addedToast(done))
      }
      if (refused.size === 0) {
        handOff(ADDED_PEOPLE, done)
        navigate('/team')
        return
      }
      setAdded((before) => [...before, ...done])
      setRows((all) => all.filter((r) => refused.has(r.key)).map((r) => ({ ...r, error: refused.get(r.key) ?? null })))
    },
  })

  if (me.data && me.data.role !== 'admin') {
    return (
      <PageShell title="Add people" crumbs={CRUMBS} onEscape={back}>
        <PageEmpty icon="lock" title="Organisation admins only" hint="An admin of the organisation adds people." />
      </PageShell>
    )
  }

  const submit = () => {
    if (add.isPending) return
    // An empty extra row is ignored; a lone empty row is a missing address.
    const filled = rows.filter((r, i) => r.email.trim() || r.name.trim() || i === 0)
    const seen: string[] = []
    const checked = filled.map((r) => {
      const email = r.email.trim()
      const error = emailProblem(email, seen)
      seen.push(email.toLowerCase())
      return { ...r, error }
    })
    setRows(checked)
    const first = checked.find((r) => r.error)
    if (first) {
      emailRefs.current.get(first.key)?.focus()
      return
    }
    add.mutate(checked)
  }

  const count = rows.filter((r, i) => r.email.trim() || i === 0).length
  const verb = access === 'invite' ? (count > 1 ? `Send ${count} invites` : 'Send invite') : count > 1 ? `Create ${count} accounts` : 'Create account'
  const many = rows.length > 1
  /** An input's name, told apart by row once there are several. */
  const named = (what: string, i: number) => (many ? `${what}, person ${i + 1}` : what)

  return (
    <PageShell
      title="Add people"
      subtitle="Invite people by email, or make their accounts now and pass each a temporary password."
      crumbs={CRUMBS}
      onEscape={back}
    >
      {added.length > 0 && (
        <div className="form-stack" style={{ gap: 'var(--space-4)' }}>
          {added.map((person) =>
            person.kind === 'created' ? (
              <TemporaryPasswordNotice
                key={person.account.email}
                issued={{ email: person.account.email, password: person.account.temporary_password, reason: 'created' }}
                onDismiss={() => setAdded((all) => all.filter((p) => p !== person))}
              />
            ) : (
              !person.invite.emailed && (
                <UnsentInvite key={person.invite.email} invite={person.invite} onDismiss={() => setAdded((all) => all.filter((p) => p !== person))} />
              )
            ),
          )}
        </div>
      )}
      <form
        className="form-stack"
        noValidate
        aria-label="Add people"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="people-rows" data-access={access} data-many={many || undefined}>
          <div className="people-row people-row--head" aria-hidden="true">
            <span className="ui-label">Email address</span>
            {access === 'password' && <span className="ui-label">Display name</span>}
            <span className="ui-label">Role</span>
          </div>
          {rows.map((row, i) => {
            const errorId = `person-${row.key}-error`
            return (
              <div className="people-row" key={row.key} role="group" aria-label={many ? `Person ${i + 1}` : 'Person'}>
                <div className="people-cell">
                  <TextInput
                    ref={(el) => {
                      if (el) emailRefs.current.set(row.key, el)
                      else emailRefs.current.delete(row.key)
                    }}
                    type="email"
                    aria-label={named('Email address', i)}
                    placeholder="colleague@company.com"
                    autoComplete="off"
                    autoFocus={i === 0}
                    value={row.email}
                    aria-invalid={row.error ? true : undefined}
                    aria-describedby={row.error ? errorId : undefined}
                    onChange={(e) => change(row.key, { email: e.target.value, error: null })}
                  />
                  {row.error && (
                    <p className="ui-error" id={errorId} role="alert">
                      {row.error}
                    </p>
                  )}
                </div>
                {access === 'password' && (
                  <TextInput
                    aria-label={named('Display name', i)}
                    placeholder="Optional"
                    value={row.name}
                    onChange={(e) => change(row.key, { name: e.target.value })}
                  />
                )}
                <Select aria-label={named('Role', i)} value={row.role} onChange={(e) => change(row.key, { role: e.target.value as TeamRole })}>
                  {ADD_ROLES.map((option) => (
                    <option key={option} value={option}>
                      {roleLabel(option)}
                    </option>
                  ))}
                </Select>
                {many && (
                  <Button
                    variant="icon"
                    label={row.email.trim() ? `Remove ${row.email.trim()}` : `Remove person ${i + 1}`}
                    icon={<Icon name="close" />}
                    onClick={() => removeRow(row.key)}
                  />
                )}
              </div>
            )
          })}
          <div>
            <Button size="sm" icon={<Icon name="plus" />} onClick={addRow}>
              Add another person
            </Button>
          </div>
          <p className="help-line">Admins manage people, groups, models and settings. Members use igni.</p>
        </div>
        <div className="ui-field">
          <span className="ui-label">How they get in</span>
          <RadioCards<Access>
            legend="How they get in"
            value={access}
            onChange={setAccess}
            options={[
              {
                value: 'invite',
                label: 'Email an invite',
                title: 'Email an invite',
                description: 'They sign up with a code sent to their address and choose their password. They set their own name.',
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
          <Link className="button button--secondary" to="/team">
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={add.isPending}>
            {verb}
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
