/** Models & limits, a server page: where igni sends requests (Model connections) and the ceilings and defaults every organisation works with (Server limits). */

import { HeaderTabs } from '../ui/HeaderTabs'
import { useTabParam } from '../ui/useTabParam'
import { CloudLimitsPage } from './CloudLimitsPage'
import { InferencePage } from './InferencePage'

const TABS = ['connections', 'limits'] as const

export function ModelsAndLimitsPage() {
  const [tab, setTab] = useTabParam(TABS, 'connections')
  const frame = {
    title: 'Models & limits',
    tabs: (
      <HeaderTabs
        label="Models & limits"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'connections', label: 'Model connections' },
          { value: 'limits', label: 'Server limits' },
        ]}
      />
    ),
  }
  return tab === 'limits' ? <CloudLimitsPage frame={frame} /> : <InferencePage frame={frame} />
}
