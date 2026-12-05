/**
 * Creating, adding and changing settings happen on pages with breadcrumbs,
 * never in a dialog. The one dialog the portal keeps is ConfirmDialog: it
 * asks before a single action that cannot be undone (delete, discard,
 * revoke) and names what it does.
 *
 * So no product file renders `<Dialog` or imports the Dialog primitive
 * except ConfirmDialog, and the few named below with the reason each is
 * still here. A new dialog fails this until it is a page, or a
 * confirmation.
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, test } from 'vitest'

const SRC = join(process.cwd(), 'src')

/** Files allowed the Dialog primitive (ui/Dialog.tsx defines it), each with why. */
const ALLOWED: Record<string, string> = {
  'ui/ConfirmDialog.tsx': 'the confirmation of one action that cannot be undone, which may stay a dialog',
  'components/inference/NodeDialog.tsx': 'deleted on its own branch, which replaces it with the connection pages',
}

function productFiles(dir = SRC): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'test') out.push(...productFiles(full))
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full)
    }
  }
  return out
}

/** Whether `text` renders the Dialog primitive or imports it. */
function usesDialog(text: string): boolean {
  return /<Dialog[\s>]/.test(text) || /from ['"][./]*(ui\/)?Dialog['"]/.test(text)
}

describe('no dialogs but confirmations', () => {
  test('the scan reads the product files, and sees the primitive', () => {
    const files = productFiles()
    expect(files.length).toBeGreaterThan(100)
    // Guards the matcher: ConfirmDialog builds on the primitive, so it must read as using it.
    expect(usesDialog(readFileSync(join(SRC, 'ui/ConfirmDialog.tsx'), 'utf8'))).toBe(true)
  })

  test('the matcher tells a dialog from a confirmation', () => {
    expect(usesDialog("import { Dialog } from '../ui/Dialog'")).toBe(true)
    expect(usesDialog('return <Dialog title="Add">')).toBe(true)
    expect(usesDialog("import { ConfirmDialog } from '../ui/ConfirmDialog'")).toBe(false)
    expect(usesDialog('<ConfirmDialog title="Delete?" />')).toBe(false)
  })

  test('only the allowed files use the Dialog primitive', () => {
    const using = productFiles()
      .filter((file) => usesDialog(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file))
      .sort()
    expect(using.filter((file) => !(file in ALLOWED))).toEqual([])
  })

  test('every allowance is still needed', () => {
    // An allowance whose file no longer uses the primitive is a door left open.
    const present = new Set(productFiles().map((file) => relative(SRC, file)))
    for (const file of Object.keys(ALLOWED)) {
      expect(present.has(file), `${file} is gone: take it off the list`).toBe(true)
      expect(usesDialog(readFileSync(join(SRC, file), 'utf8')), file).toBe(true)
    }
  })
})
