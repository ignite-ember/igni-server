/** What the Usage tab says of the suspended workspaces that will not start, one sentence per entry. */

import type { CloudLive, UnstartableWorkspaces } from '../live/types'

/** The sentence for one entry: how many, which image, and whose server does not keep it. */
export function unstartableSentence(entry: UnstartableWorkspaces): string {
  const many = entry.count !== 1
  const subject = many ? `${entry.count} suspended workspaces` : '1 suspended workspace'
  const verb = many ? 'need' : 'needs'
  const ending = many ? 'they will not start.' : 'it will not start.'
  if (entry.node_id) return `${subject} on node ${entry.node_id} ${verb} image ${entry.image}, which is not kept there: ${ending}`
  const server = many ? 'which is not kept on their server' : 'which is not kept on its server'
  return `${subject} ${verb} image ${entry.image}, ${server}: ${ending}`
}

/** Every sentence, in the order the server listed them; none when there is nothing to say. */
export function unstartableSentences(live: CloudLive | undefined): string[] {
  return (live?.unstartable ?? []).map(unstartableSentence)
}
