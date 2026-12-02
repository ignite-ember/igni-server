/** MiB as GB for people: whole numbers plain, otherwise one decimal. */
export function gb(mib: number): string {
  const v = mib / 1024
  return `${Number.isInteger(v) ? v : v.toFixed(1)} GB`
}

/** A GB field's text as MiB for the server; null when it is not a positive number. */
export function mibOf(text: string): number | null {
  const n = Number(text)
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? Math.round(n * 1024) : null
}

/** MiB as the GB a field shows. */
export function gbText(mib: number): string {
  const v = mib / 1024
  return String(Number.isInteger(v) ? v : Number(v.toFixed(2)))
}

export function sizeLine(p: { normal_memory_mib: number; memory_mib: number; vcpus: number }): string {
  return `${gb(p.normal_memory_mib)}, grows to ${gb(p.memory_mib)} · ${p.vcpus} ${p.vcpus === 1 ? 'CPU' : 'CPUs'}`
}

export function sleepLine(seconds: number | null): string {
  if (seconds === null) return 'Never sleeps'
  if (seconds < 120) return `Sleeps after ${seconds} s idle`
  return `Sleeps after ${Math.round(seconds / 60)} minutes idle`
}

/** How long a paused workspace keeps its memory before it goes to disk; null is the server's 300 seconds. */
export function pauseLine(seconds: number | null | undefined): string {
  const s = seconds ?? 300
  if (s === 0) return 'Goes to disk when it sleeps'
  if (s < 120) return `Paused in memory for ${s} s, then to disk`
  return `Paused in memory for ${Math.round(s / 60)} minutes, then to disk`
}

/** How a profile treats an app's workspace nobody wakes. */
export function appCleanupLine(days: number | null | undefined): string {
  return days == null ? "An app's unused workspace is kept" : `An app's workspace is deleted after ${days} ${days === 1 ? 'day' : 'days'} unused`
}
