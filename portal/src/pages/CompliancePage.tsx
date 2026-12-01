/**
 * What auditors and GDPR requests ask for: who did what, who has access,
 * a person's data, and how long it is kept.
 *
 * The tab lives in `?tab=`, so a runbook link lands where it says; the
 * old `#audit` / `#erasure` hashes still land on their tab. Every endpoint
 * behind these tabs is admin-only, and the sidebar hides the entry for a
 * member.
 */

import { useLocation, useNavigate } from 'react-router-dom'

import { AccessReviewTab } from '../components/compliance/AccessReviewTab'
import { AuditTrailTab } from '../components/compliance/AuditTrailTab'
import { ErasureTab } from '../components/compliance/ErasureTab'
import { SubjectAccessTab } from '../components/compliance/SubjectAccessTab'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { PageShell } from '../ui/PageShell'
import { HeaderTabs } from '../ui/HeaderTabs'
import { ErasuresPage } from './ErasuresPage'

function DataRequests() {
  return (
    <div className="form-stack">
      <SubjectAccessTab />
      <ErasureTab />
    </div>
  )
}

const TABS = [
  { id: 'activity', label: 'Activity', Panel: AuditTrailTab, hashes: ['audit'] },
  { id: 'access', label: 'Who has access', Panel: AccessReviewTab, hashes: ['access-review'] },
  { id: 'data-requests', label: 'Data requests', Panel: DataRequests, hashes: ['subject-access', 'erasure'] },
  { id: 'retention', label: 'Retention', Panel: ErasuresPage, hashes: [] as string[] },
] as const

type Tab = (typeof TABS)[number]

/** The tab `?tab=` (or an old hash) names, or Activity for anything else. */
function complianceTabOf(search: string, hash: string): Tab['id'] {
  const asked = new URLSearchParams(search).get('tab')
  const byQuery = TABS.find((t) => t.id === asked)
  if (byQuery) return byQuery.id
  const key = hash.replace('#', '')
  return TABS.find((t) => (t.hashes as readonly string[]).includes(key))?.id ?? 'activity'
}

export function CompliancePage() {
  useDocumentTitle('Activity & compliance', 'Who did what, who has access, a person’s data, and how long it is kept.')
  const location = useLocation()
  const navigate = useNavigate()
  const current = complianceTabOf(location.search, location.hash)
  const tab = TABS.find((t) => t.id === current)!

  return (
    <PageShell
      title="Activity & compliance"
      subtitle="What auditors and GDPR requests ask for: who did what, who has access, a person's data, and how long it's kept."
      tabs={
        <HeaderTabs
          label="Activity & compliance"
          value={current}
          onChange={(id) => navigate(id === 'activity' ? '/compliance' : `/compliance?tab=${id}`, { replace: true })}
          tabs={TABS.map((t) => ({ value: t.id, label: t.label }))}
        />
      }
    >
      <tab.Panel />
    </PageShell>
  )
}
