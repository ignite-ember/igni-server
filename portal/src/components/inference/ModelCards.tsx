import { useId } from 'react'

import type { PinnedNode } from '../../types'
import { Card } from '../../ui/Card'
import { CardGrid } from '../../ui/CardGrid'
import { Chip } from '../../ui/Chip'
import { Icon } from '../../ui/Icon'
import { countOf } from '../../utils/plural'
import { modelPath } from './fleet'
import { acceptsImages, concurrencyWords, maxOutputWords, ownSettingsOf } from './modelSettings'

/**
 * "Models": one card per model the stored connection serves, its values at a
 * glance as chips, "(default)" where it takes the connection's. A card opens
 * the model's own page, which sets them.
 */
export function ModelCards({ node }: { node: PinnedNode }) {
  const id = useId()
  if (node.models.length === 0) return null
  return (
    <section className="panel-group" aria-labelledby={id}>
      <header className="panel-group-head">
        <h2 className="panel-group-title" id={id}>
          Models
        </h2>
        <span className="panel-group-count">{countOf(node.models.length, 'model')}</span>
      </header>
      <p className="help-line">
        Open a model to set its own values. Anything it does not set takes the connection&apos;s; a model switched off is neither
        routed to nor listed.
      </p>
      <CardGrid labelledBy={id}>
        {node.models.map((model) => (
          <ModelCard key={model} node={node} model={model} />
        ))}
      </CardGrid>
    </section>
  )
}

function ModelCard({ node, model }: { node: PinnedNode; model: string }) {
  const own = ownSettingsOf(node, model)
  return (
    <Card
      name={model}
      to={modelPath(node.node_id, model)}
      tile={<Icon name="sparkle" />}
      chips={
        <>
          {own.enabled === false ? <Chip tone="faint">Off</Chip> : <Chip>Enabled</Chip>}
          {acceptsImages(node, own) ? <Chip>Accepts images</Chip> : <Chip tone="faint">No images</Chip>}
          <Chip>Max output tokens: {maxOutputWords(node, own)}</Chip>
          <Chip>Requests at a time: {concurrencyWords(node, own)}</Chip>
        </>
      }
    />
  )
}
