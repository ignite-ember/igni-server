/**
 * No model is ever typed into a comma-separated field, or as a
 * `name = provider-name` line, where models are picked: the add page and a
 * saved connection's Models tab.
 *
 * Adding a connection used to be a dialog whose models were one text field
 * ("Comma-separated: the names igni's users will ask for") and a textarea of
 * `name = provider-name` lines, and the connection page had the same field.
 * Both were replaced: models are ticked in what the provider listed, or
 * added one per row by their ID and tested. This keeps the old shapes from
 * coming back, by name, in any source file but the two the per-model
 * settings restoration brought back: the draft, which carries what a
 * connection stores, and the connection tab's own-server models field.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

const SRC = join(process.cwd(), 'src')

/** Every source file under `src`, tests excluded. */
function sources(): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== '__tests__' && entry.name !== 'test') walk(full)
      } else if (/\.(tsx?|css)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        out.push({ path: relative(SRC, full), text: readFileSync(full, 'utf8') })
      }
    }
  }
  walk(SRC)
  return out
}

/** What the comma field and the provider-name textarea were built from. */
const RETIRED = [
  /comma-separated/i,
  /\bmodelsText\b/,
  /\bmodelIdsText\b/,
  /\bmodelsIn\(/,
  /\bparseModelIds\b/,
  /name = provider-name/,
  /\bproviderNameExample\b/,
  /\bNodeDialog\b/,
]

/**
 * Where the connection's stored models and each model's settings live again:
 * the draft holds them for every node and sends them back whole, and the
 * connection tab still shows an own server's models as one field. Every
 * other file — the add page, the Models tab, a cloud's connection tab — still
 * picks models from a listing or one tested row at a time.
 */
const RESTORED = new Set([join('components', 'inference', 'nodeDraft.ts'), join('pages', 'EditNodePage.tsx')])

describe('model lists', () => {
  test('no source but the restored two types models as a comma list or as name = provider-name lines', () => {
    const found = sources()
      .filter(({ path }) => !RESTORED.has(path))
      .flatMap(({ path, text }) => RETIRED.filter((pattern) => pattern.test(text)).map((pattern) => `${path}: ${pattern}`))
    expect(found, 'models are ticked in a listing or added one per row, never typed as a list').toEqual([])
  })

  test('the rule reads the files it means to', () => {
    // A walk that found nothing would pass the rule above by reading nothing.
    const paths = sources().map((s) => s.path)
    expect(paths).toContain(join('pages', 'EditNodePage.tsx'))
    expect(paths).toContain(join('components', 'inference', 'CloudBackendFields.tsx'))
    expect(paths).toContain(join('components', 'inference', 'nodeDraft.ts'))
  })
})
