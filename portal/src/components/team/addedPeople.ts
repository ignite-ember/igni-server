/** What adding people did for each of them, handed from Team › Add people to the Team page. */

import type { CreatedAccount, InvitedMember } from '../../types'

/** One person added: invited (emailed or not) or given an account with a temporary password. */
export type AddedPerson = { kind: 'invited'; invite: InvitedMember } | { kind: 'created'; account: CreatedAccount }

/** The handoff key the Team page reads what Add people did under. */
export const ADDED_PEOPLE = 'team-added-people'

/** "a", "a and b", "a, b and c". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

function emailOf(person: AddedPerson): string {
  return person.kind === 'invited' ? person.invite.email : person.account.email
}

/** The toast that names who was added (one way of getting in per submission), and what is still the admin's to pass on. */
export function addedToast(people: readonly AddedPerson[]): { title: string; body?: string } {
  const all = people.map(emailOf)
  const many = people.length > 1
  if (people.some((p) => p.kind === 'created')) {
    return {
      title: `Added ${listed(all)}`,
      body: `Pass on ${many ? 'each temporary password' : 'the temporary password'} below: you will not see ${many ? 'them' : 'it'} again.`,
    }
  }
  const unsent = people.filter((p) => p.kind === 'invited' && !p.invite.emailed).map(emailOf)
  if (unsent.length === 0) return { title: `${many ? 'Invites' : 'Invite'} sent to ${listed(all)}.` }
  return {
    title: `Invited ${listed(all)}`,
    body: `No email was sent to ${listed(unsent)}: pass on ${unsent.length > 1 ? 'their links' : 'the link'} below.`,
  }
}
