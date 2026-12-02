/** Day-level dates ("1 Dec 2026"), relative for recent events, "—" for missing ones. */

const DAY = 86_400_000

export function formatDay(value: string | null | undefined): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatExact(value: string | null | undefined): string | undefined {
  if (!value) return undefined
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", then the day; future dates read "in 3 days". */
export function formatRelative(value: string | null | undefined, now: number = Date.now()): string {
  if (!value) return '—'
  const t = new Date(value).getTime()
  if (Number.isNaN(t)) return '—'
  const diff = now - t
  const future = diff < 0
  const abs = Math.abs(diff)
  if (abs < 60_000) return future ? 'in a moment' : 'just now'
  if (abs < 3_600_000) {
    const m = Math.round(abs / 60_000)
    return future ? `in ${m} min` : `${m} min ago`
  }
  if (abs < DAY) {
    const h = Math.round(abs / 3_600_000)
    return future ? `in ${h} h` : `${h} h ago`
  }
  const days = Math.round(abs / DAY)
  if (days === 1) return future ? 'tomorrow' : 'yesterday'
  if (days < 30) return future ? `in ${days} days` : `${days} days ago`
  return formatDay(value)
}

/** "Today", "Yesterday", or the day. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso)
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((start(now) - start(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return formatDay(iso)
}
