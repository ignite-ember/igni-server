/**
 * One member's own secrets, for an org admin, under Team › the member:
 * names only, given to that member's cloud igni alone.
 */

import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { SecretsSection } from '../components/secrets/SecretsSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { TeamMemberList } from '../types'
import { Banner } from '../ui/Banner'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'

export function MemberSecretsPage() {
  const { userId = '' } = useParams<{ userId: string }>()
  const navigate = useNavigate()
  const team = useQuery({
    queryKey: ['team-members'],
    queryFn: () => client.get<TeamMemberList>('/portal/team').then((r) => r.data),
  })
  const member = team.data?.members.find((m) => m.user_id === userId)
  const name = member ? (member.full_name ?? member.email) : 'Member'
  const title = `${name}'s secrets`
  useDocumentTitle(title)

  const shell = (children: React.ReactNode) => (
    <PageShell title={title} crumbs={[{ label: 'Team', to: '/team' }, { label: title }]} onEscape={() => navigate('/team')}>
      {children}
    </PageShell>
  )

  if (team.isError) {
    return shell(<PageEmpty icon="lock" title="Organisation admins only" hint={refusalOf(team.error, 'This page is not available to you.')} />)
  }
  if (!team.data) return shell(<PageLoading label="Loading the member…" />)
  if (!member) return shell(<Banner title="This person may have left the team.">There is no member with this address in the organisation.</Banner>)

  return shell(
    <SecretsSection
      path={`/portal/members/${encodeURIComponent(member.user_id)}/secrets`}
      pagesAt={`/team/${encodeURIComponent(member.user_id)}/secrets`}
      who={`Only ${name}'s own cloud igni's agents get these, as environment variables in their shell commands. They override group secrets of the same name.`}
    />,
  )
}
