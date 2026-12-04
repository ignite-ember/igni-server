import { useState } from 'react'

import type { BackendKind, DetectedLimits, ListedModel } from '../../../types'
import { Button } from '../../../ui/Button'
import { Chip } from '../../../ui/Chip'
import { Icon } from '../../../ui/Icon'
import { countOf } from '../../../utils/plural'
import { isBedrockProfile, limitsWords, matches } from './modelChoice'
import '../inference.css'

/**
 * What the provider listed, to tick: searchable, with Select all and
 * Select none over what the search shows, and the limits each model
 * reported beside it.
 */
export function ListedModels({
  kind,
  models,
  detected,
  selected,
  onChange,
}: {
  kind: BackendKind
  models: ListedModel[]
  detected: DetectedLimits[]
  selected: string[]
  onChange: (selected: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const shown = models.filter((m) => matches(m, query))
  const shownIds = shown.map((m) => m.id)
  const limitsOf = (id: string) => detected.find((d) => d.model === id)

  function toggle(id: string) {
    onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id])
  }

  return (
    <div className="listed-models">
      <div className="listed-models-tools">
        {models.length > 6 && (
          <label className="page-search listed-models-search">
            <Icon name="search" size={14} />
            <input
              className="page-search-input"
              value={query}
              placeholder={`Search ${countOf(models.length, 'model')}`}
              aria-label="Search the models"
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.preventDefault()
              }}
            />
          </label>
        )}
        <span className="small muted listed-models-count" aria-live="polite">
          {selected.length} of {models.length} chosen{/* count-ok: "of" and "chosen" have no plural */}
        </span>
        <Button size="sm" variant="ghost" onClick={() => onChange([...new Set([...selected, ...shownIds])])}>
          Select all
        </Button>
        <Button size="sm" variant="ghost" onClick={() => onChange(selected.filter((id) => !shownIds.includes(id)))}>
          Select none
        </Button>
      </div>
      <ul className="listed-models-list" aria-label="Listed models">
        {shown.map((model) => {
          const limits = limitsWords(limitsOf(model.id))
          const named = model.display_name && model.display_name !== model.id
          return (
            <li key={model.id}>
              <label className="listed-model">
                <input type="checkbox" checked={selected.includes(model.id)} onChange={() => toggle(model.id)} />
                <span className="listed-model-text">
                  <span className="listed-model-name">
                    {named ? model.display_name : <span className="mono">{model.id}</span>}
                    {kind === 'bedrock' && isBedrockProfile(model.id) && <Chip tone="faint">Inference profile</Chip>}
                  </span>
                  {named && <span className="mono faint small">{model.id}</span>}
                </span>
                {limits && <span className="small faint listed-model-limits">{limits}</span>}
              </label>
            </li>
          )
        })}
        {shown.length === 0 && <li className="help-line listed-models-empty">No model matches “{query.trim()}”.</li>}
      </ul>
    </div>
  )
}
