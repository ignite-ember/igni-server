/** An offered extension, as an organisation's admin reads it: its name, whether it is New, and what enabling it lets it reach. */

import type { OrganisationExtension } from '../../types'

/** Its page under the organisation's Extensions. */
export function orgExtensionPath(clientId: string): string {
  return `/extensions/${encodeURIComponent(clientId)}`
}

/** The extension's own name, or its service's while it has not uploaded one. */
export function extensionName(extension: OrganisationExtension): string {
  return extension.extension?.name ?? extension.name
}

/** Offered here and never decided on; an older server without the flag says so by `decided_at`. */
export function isNew(extension: OrganisationExtension): boolean {
  return extension.new ?? (!extension.approved && extension.decided_at === null)
}

const GRANT_WORDS: Record<string, string> = {
  messages: 'post messages in its own chats with your people’s agents',
  attachments: 'send files with what it sends them',
  chats: 'open and act on chats with your people’s agents',
  functions: 'run its own functions, with the sealed secrets that name it',
}

/** What enabling it lets it reach, in the organisation's words. */
export function reachOf(extension: OrganisationExtension, orgName: string): string[] {
  return [
    `get tokens to act in ${orgName}`,
    `read ${orgName}’s member directory: names, addresses and roles`,
    `send notifications to people in ${orgName}`,
    'sign people in to its own pages',
    'reach the machines of the groups and apps you switch it on for',
    ...extension.service_grants.map((grant) => GRANT_WORDS[grant] ?? `use its “${grant}” permission`),
  ]
}
