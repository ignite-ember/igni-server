/** A command as the server takes it: up to 16,384 characters (`MAX_COMMAND`), run with /bin/sh in the workspace. */

export const MAX_COMMAND = 16384

/** The counter appears once a command is this close to the limit. */
export const NEAR_LIMIT = MAX_COMMAND - 1024

/** The editor grows to this many lines, then scrolls. */
export const MAX_ROWS = 16

/** Line numbers appear past this many lines. */
export const NUMBERED_FROM = 4

/** The history shows this many lines of a long command until it is opened. */
export const PREVIEW_LINES = 3

export function linesOf(command: string): string[] {
  return command.split('\n')
}

/** How many rows the editor shows: one to start, one per line, at most MAX_ROWS. */
export function rowsFor(command: string): number {
  return Math.min(MAX_ROWS, Math.max(1, linesOf(command).length))
}

/** What the history shows of a command: all of it, or its first lines and how many are hidden. */
export function previewOf(command: string, expanded: boolean): { text: string; hidden: number } {
  const lines = linesOf(command.replace(/\n+$/, ''))
  if (expanded || lines.length <= PREVIEW_LINES) return { text: lines.join('\n'), hidden: 0 }
  return { text: lines.slice(0, PREVIEW_LINES).join('\n'), hidden: lines.length - PREVIEW_LINES }
}

/** ⌘ on a Mac, Ctrl elsewhere. */
export const RUN_KEY = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ Enter' : 'Ctrl+Enter'
