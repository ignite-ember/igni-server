/** Models: every connection with its health as a chip, and the reason when it is not working. */

import type { InferenceStatus } from '../../types'
import { StatusChip } from '../../ui/StatusChip'
import { HomeSection } from './HomeSection'
import { connectionChips } from './homeData'

interface ModelsSectionProps {
  inference: InferenceStatus | undefined
  loading: boolean
  error: boolean
  retry: () => void
  /** Super admins manage the connections; everyone else sees their status. */
  canManage: boolean
}

export function ModelsSection({ inference, loading, error, retry, canManage }: ModelsSectionProps) {
  const chips = inference ? connectionChips(inference.nodes) : []
  return (
    <HomeSection
      title="Models"
      link={canManage ? { label: 'Open Model connections', to: '/inference' } : { label: 'Open Models', to: '/models' }}
      loading={loading}
      error={error ? { what: 'the model connections', retry } : null}
      empty={
        inference && chips.length === 0 ? (
          <>
            <p className="home-empty-title">No model is connected</p>
            <p className="home-empty-hint">Nobody can use igni until one is. {canManage ? 'Add one in Model connections.' : 'Ask whoever runs this server.'}</p>
          </>
        ) : undefined
      }
    >
      <ul className="home-rows" aria-label="Model connections">
        {chips.map((c) => (
          <li key={c.id} className="home-row">
            <span className="home-row-main">
              <span className="home-row-name">{c.name}</span>
              <StatusChip status={c.status}>{c.word}</StatusChip>
            </span>
            <span className="home-row-meta">{c.models.join(', ') || 'No models listed'}</span>
            {c.problem && <span className="home-row-problem">{c.problem}</span>}
          </li>
        ))}
      </ul>
    </HomeSection>
  )
}
