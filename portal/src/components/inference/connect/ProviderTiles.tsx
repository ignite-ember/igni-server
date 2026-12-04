import { Link } from 'react-router-dom'

import type { Provider } from './providers'
import '../inference.css'

/** The first step: one tile per provider, each a link to `?kind=`, so Back returns here. */
export function ProviderTiles({ providers, hrefOf }: { providers: readonly Provider[]; hrefOf: (provider: Provider) => string }) {
  return (
    <nav aria-label="Providers">
      <ul className="provider-tiles">
        {providers.map((provider) => (
          <li key={provider.id}>
            <Link className="provider-tile" to={hrefOf(provider)}>
              <span className="provider-tile-title">{provider.title}</span>
              <span className="provider-tile-desc">{provider.description}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
