import { useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { AccessFlag, AccessReview, AccessReviewRow } from '../../types'
import { Banner } from '../../ui/Banner'
import { Chip, type ChipTone } from '../../ui/Chip'
import { formatDay, formatExact } from '../../ui/dates'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'
import { PageLoading } from '../../ui/PageShell'
import { Table, type Column } from '../../ui/Table'

const FLAG_LABEL: Record<AccessFlag, { text: string; tone: ChipTone }> = {
  invitation_pending: { text: 'Invitation pending', tone: 'neutral' },
  never_signed_in: { text: 'Never signed in', tone: 'attention' },
  dormant: { text: 'Dormant', tone: 'attention' },
  suspended: { text: 'Suspended', tone: 'danger' },
}

/** Who has access, how they got it, and whether they are using it. */
/** Sign-in methods in plain words. */
const PROVIDER_NAMES: Record<string, string> = { email: 'Email and password', google: 'Google', oidc: 'Single sign-on', saml: 'Single sign-on', code: 'Email code' }

export function AccessReviewTab() {
  const [days, setDays] = useState(90)

  const query = useQuery({
    queryKey: ['access-review', days],
    placeholderData: keepPreviousData,
    queryFn: () =>
      client
        .get<AccessReview>(`/portal/access-review?dormant_after_days=${days}`)
        .then((r) => r.data),
  })

  const columns: Column<AccessReviewRow>[] = [
    {
      key: 'person',
      header: 'Person',
      width: '30%',
      render: (row) => (
        <>
          <span className="cell-truncate">{row.full_name ?? row.email ?? 'unknown'}</span>
          {row.full_name && row.email && <span className="cell-sub">{row.email}</span>}
        </>
      ),
    },
    { key: 'role', header: 'Role', width: '11%', render: (row) => (row.role === 'admin' ? 'Admin' : row.role === 'member' ? 'Member' : row.role) },
    // An unclaimed invitation has no user, so no provider.
    { key: 'how', header: 'Signs in with', width: '14%', render: (row) => (row.auth_provider ? PROVIDER_NAMES[row.auth_provider] ?? row.auth_provider : <span className="faint">—</span>) },
    { key: 'granted', header: 'Granted', width: '13%', render: (row) => formatDay(row.granted_at) },
    {
      key: 'last',
      header: 'Last sign-in',
      width: '14%',
      render: (row) => (row.last_sign_in_at ? <span title={formatExact(row.last_sign_in_at)}>{`${formatDay(row.last_sign_in_at)} (${row.days_since_sign_in}d)`}</span> : '—'),
    },
    {
      key: 'flags',
      header: 'Flags',
      render: (row) => (
        <span className="chip-row">
          {row.flags.map((flag) => (
            <Chip key={flag} tone={FLAG_LABEL[flag].tone}>
              {FLAG_LABEL[flag].text}
            </Chip>
          ))}
        </span>
      ),
    },
  ]

  return (
    <div className="form-stack">
      <p className="help-line">
        Who has access, how they got it, and whether they are using it. SOC 2 CC6.3 and ISO 27001 A 5.18 both ask
        for this periodically; the answer is meant to be boring.
      </p>

      <div className="filter-row">
        <Field label="Dormant after (days)">
          <TextInput type="number" min={1} value={days} style={{ maxWidth: 120 }} onChange={(e) => setDays(Math.max(1, Number(e.target.value) || 1))} />
        </Field>
        {query.data && (
          <span className="chip-row" style={{ paddingBottom: 'var(--space-3)' }}>
            {/* count-ok: "with access" is not the noun being counted. */}
            <Chip>{query.data.total} with access</Chip>
            <Chip>{query.data.active} active</Chip>
            <Chip tone={query.data.needs_review > 0 ? 'attention' : 'neutral'}>{query.data.needs_review} need review</Chip>
          </span>
        )}
      </div>

      {query.isError && <Banner title="Could not run the access review">{refusalOf(query.error)}</Banner>}

      {query.isLoading ? (
        <PageLoading />
      ) : (
        <Table label="Who has access" columns={columns} rows={query.data?.rows ?? []} rowKey={(row) => row.user_id ?? row.email ?? 'row'} />
      )}

      {query.data && (
        <p className="help-line">
          Generated {formatExact(query.data.generated_at)}. Dormant means no sign-in for {query.data.dormant_after_days} days.
        </p>
      )}
    </div>
  )
}
