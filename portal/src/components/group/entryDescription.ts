/** The one-line `description:` an entry's front matter carries, if any. */
export function describedAs(content: string): string | undefined {
  const front = /^---\n([\s\S]*?)\n---/.exec(content)
  const line = front && /^description:\s*(.+)$/m.exec(front[1])
  const text = line?.[1].trim().replace(/^['"]|['"]$/g, '')
  return text && !text.startsWith('<') ? text : undefined
}

/** The name an agent loads under: its front matter's `name:`, else the entry's own name. */
export function agentNameOf(entry: { entry_name: string; content: string }): string {
  const front = /^---\n([\s\S]*?)\n---/.exec(entry.content)
  const line = front && /^name:\s*(.+)$/m.exec(front[1])
  const name = line?.[1].trim().replace(/^['"]|['"]$/g, '')
  return name && !name.startsWith('<') ? name : entry.entry_name
}

/** What a group's agent is called in the portal: the main agent says so. */
export function entryLabel(entry: { entry_name: string; is_main?: boolean }): string {
  return entry.is_main ? `${entry.entry_name} (main)` : entry.entry_name
}

/** The group's entries with its main agent first, the rest in the order given. */
export function mainFirst<T extends { is_main?: boolean }>(entries: T[]): T[] {
  return [...entries.filter((e) => e.is_main), ...entries.filter((e) => !e.is_main)]
}
