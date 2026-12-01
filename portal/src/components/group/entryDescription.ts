/** The one-line `description:` an entry's front matter carries, if any. */
export function describedAs(content: string): string | undefined {
  const front = /^---\n([\s\S]*?)\n---/.exec(content)
  const line = front && /^description:\s*(.+)$/m.exec(front[1])
  const text = line?.[1].trim().replace(/^['"]|['"]$/g, '')
  return text && !text.startsWith('<') ? text : undefined
}
