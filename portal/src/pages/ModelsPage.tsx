/** Models: whether the team's AI works, for everyone. Managing connections is a Server page. */

import { ModelStatusCard } from '../components/inference/ModelStatusCard'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import { PageShell } from '../ui/PageShell'

export function ModelsPage() {
  useDocumentTitle('Models')
  const me = useMe()
  return (
    <PageShell title="Models" subtitle="Whether the AI your team uses is answering right now.">
      <ModelStatusCard canManage={me.data?.is_super_admin === true} />
    </PageShell>
  )
}
