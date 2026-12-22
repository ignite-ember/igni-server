/**
 * Every value in product CSS should be a design token.
 *
 * Not a rule that can be applied all at once. A sweep of the portal's
 * stylesheets found **1,172** hardcoded colours and sizes, and 823 of
 * them were in the two marketing landing pages, which carry a deliberate
 * brand palette rather than the product's design system (those now live
 * in the public site's repository). Converting the
 * rest in one change would touch every screen at once, and the portal
 * has no visual baselines to catch what moved (F67, still an open
 * decision) — so a big-bang rewrite is precisely the change that cannot
 * be verified.
 *
 * So this is a **ratchet**, not a gate. Each file carries the number of
 * literals it had when the rule was written; the count may fall and
 * never rise, and a file not listed must have none at all. New CSS is
 * therefore held to the standard immediately, and the debt can only be
 * paid down.
 *
 * A ratchet rather than an exemption list because an exemption never
 * expires. This one names a number, and the number is the work left.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'

// vitest runs from the portal root, so this is stable whichever file
// the test lives in.
const SRC = join(process.cwd(), 'src')

/**
 * Literals that are the tokens' job to decide.
 *
 * A value inside `var(--token, fallback)` is not counted: the fallback
 * is the token's own published value, written for the case where the
 * primitives stylesheet has not loaded, and is the documented way to
 * write one.
 */
const HEX = /#[0-9a-fA-F]{3,8}\b/g
const PX = /(?<![\w-])(\d+(?:\.\d+)?)px/g

/**
 * What each file still owes, as of this rule being written.
 *
 * The two landing pages were the bulk — 1,300 of the literals, a
 * marketing surface with its own visual language. They moved to the
 * public site's own repository (igni-site) on 2026-10-31 with the
 * documentation pages, and their ceilings went with them.
 */
const CEILINGS: Record<string, number> = {
  // The tokens ui-css lacks: the app's light theme, the rank and feed
  // hues (both themes), and a few portal-only
  // sizes. Everything else comes from @ignite-ember/ui-css.
  // and the wide detail page's 1400px column (`--measure-wide`).
  'ui/theme.css': 75,
  // The kit's fixed component sizes, taken from the app: switch track
  // and knob, avatar, glyph and card tiles, the 250px shelf card, the
  // feed badge and header search, dialog padding, menu and card
  // widths, a few 1px hairlines and the scrim; the app's account chip,
  // menu and theme-toggle hairlines, its 7px field padding, and its
  // picker list's 184px width, 340px height and hairline, and the
  // fields' 1px focus ring; the sidebar Server zone's hairline and
  // scope-chip border; the chosen-organisations list's hairline; the card
  // grid's 1px row track (each card spans its own height in them), the
  // refused build box's hairline, the build log's 320px height and the
  // profile page's 110px narrowest field (three to a row in its column); the
  // egress host rows' two narrowest columns (220px, 200px), the 720px width
  // they stack under, and the 26px a first row's remove button drops to sit
  // level with the fields under their labels.
  'ui/kit.css': 106,
  'pages/GroupsPage.css': 17,
  // A usage budget's meter under its setting's label: 320px to read at, no wider than the row; no token sizes a meter.
  'components/budgets/budgets.css': 1,
  // Component widths and fixed heights, kept deliberately: there is no
  // token for "how wide a filter dropdown should be", and a
  // spacing token used as a width is a token used for the wrong thing.
  'components/ContentEditor.css': 1,
  // The status chip's 6px dot and its hollow ring, the meter's 4px track.
  'ui/status.css': 5,
  'components/inference/inference.css': 0,
  'pages/cards.css': 0,
  // The Live grid: the tile's 52px minimum and its 44px phone size, the
  // white icon ink on accent tiles, the working tile's 18px glow, the hover
  // card's 240px width (placeTip measures it) and the 560px phone breakpoint.
  'components/cloud/live/live.css': 6,
  // Usage: the eight categorical chart hues for each theme (no token names a
  // chart series), the 10px band swatch, and the capacity key's 14px dashed
  // stroke, 2px like the line it stands for; Disk used's 640px phone
  // breakpoint, below which a workspace's meters go under its name.
  'components/cloud/usage/usage.css': 21,
}

function stylesheets(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) stylesheets(path, found)
    else if (entry.endsWith('.css')) found.push(path)
  }
  return found
}

function literals(source: string): number {
  let count = 0
  for (const line of source.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('*') || trimmed.startsWith('/*')) continue
    const withoutFallbacks = line.replace(/var\(--[\w-]+,\s*[^)]*\)/g, 'var(--token)')
    count += (withoutFallbacks.match(HEX) ?? []).length
    count += (withoutFallbacks.match(PX) ?? []).length
  }
  return count
}

describe('design tokens', () => {
  test('no stylesheet has more literals than it is allowed', () => {
    const over: string[] = []
    for (const path of stylesheets(SRC)) {
      const name = path.slice(SRC.length).replace(/^\/+/, '')
      const count = literals(readFileSync(path, 'utf8'))
      const ceiling = CEILINGS[name] ?? 0
      if (count > ceiling) {
        over.push(`${name}: ${count} literal(s), allowed ${ceiling}`)
      }
    }

    expect(over, [
      'These use hardcoded colours or sizes where a token exists.',
      'Spacing is --space-*, text is --text-*, colour is a role like --fg-muted,',
      'radii are --radius-*: the tokens of @ignite-ember/ui-css and ui/theme.css.',
      '',
      'If a value genuinely has no token — a component width, a fixed height —',
      'raise the ceiling in this file with the reason.',
    ].join('\n')).toEqual([])
  })

  test('every ceiling is still needed', () => {
    // A ceiling above what a file actually contains is a debt that has
    // been paid and not written down, and it lets the next literal in
    // for free. Lower it when you lower the count.
    const slack: string[] = []
    for (const [name, ceiling] of Object.entries(CEILINGS)) {
      const path = join(SRC, name)
      let source: string
      try {
        source = readFileSync(path, 'utf8')
      } catch {
        slack.push(`${name}: listed but does not exist`)
        continue
      }
      const count = literals(source)
      if (count < ceiling) slack.push(`${name}: allowed ${ceiling}, has ${count} — lower it`)
    }

    expect(slack).toEqual([])
  })

  test('the scan reads the stylesheets', () => {
    // Every assertion above is "this list is empty", so a scan that
    // found no files would pass in silence.
    const found = stylesheets(SRC)
    expect(found.length).toBeGreaterThan(5)
    expect(literals('color: #ff0000; padding: 8px;')).toBe(2)
    expect(literals('color: var(--fg-muted);')).toBe(0)
  })
})
