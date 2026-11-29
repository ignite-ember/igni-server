import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Banner, PageHeader, Stack, Text } from '@primer/react'
import { Blankslate } from '@primer/react/experimental'
import { HourglassIcon } from '@primer/octicons-react'
import client from '../api/client'
import { RunQuotaSection } from '../components/limits/RunQuotaSection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { UserMe } from '../types'

/**
 * An org admin's limits on an agent's turn: tighter than the platform's
 * caps, which are shown as the ceiling, and inherited where left empty.
 */
export function RunLimitsPage() {
  useDocumentTitle('Turn limits')
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null)
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const orgId = me.data?.org_id ?? ''

  if (me.data && (me.data.role !== 'admin' || !orgId)) {
    return (
      <Blankslate>
        <Blankslate.Heading>Organisation admins only</Blankslate.Heading>
        <Blankslate.Description>An organisation&apos;s turn limits are set by its admins.</Blankslate.Description>
      </Blankslate>
    )
  }

  return (
    <Stack gap="spacious">
      <PageHeader>
        <PageHeader.TitleArea>
          <PageHeader.LeadingVisual>
            <HourglassIcon />
          </PageHeader.LeadingVisual>
          <PageHeader.Title>Turn limits</PageHeader.Title>
        </PageHeader.TitleArea>
        <PageHeader.Description>
          <Text>What one agent turn may spend in your organisation. The platform&apos;s limits are the ceiling.</Text>
        </PageHeader.Description>
      </PageHeader>

      {feedback && (
        <Banner
          variant={feedback.ok ? 'success' : 'critical'}
          title={feedback.ok ? 'Saved' : 'Not saved'}
          description={feedback.message}
          onDismiss={() => setFeedback(null)}
        />
      )}

      {orgId && (
        <Stack role="list" aria-label="Turn limits">
          <RunQuotaSection
            orgId={orgId}
            name={me.data?.org_display_name ?? 'Your organisation'}
            onSaved={(message, ok) => setFeedback({ ok, message })}
          />
        </Stack>
      )}
    </Stack>
  )
}
