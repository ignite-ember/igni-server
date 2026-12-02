import { describe, expect, test } from 'vitest'

import { MAX_ROWS, PREVIEW_LINES, previewOf, rowsFor } from '../commandText'

describe('commandText', () => {
  test('rows: one to start, one per line, at most sixteen', () => {
    expect(rowsFor('')).toBe(1)
    expect(rowsFor('a')).toBe(1)
    expect(rowsFor('a\nb')).toBe(2)
    expect(rowsFor('x\n'.repeat(MAX_ROWS - 1) + 'x')).toBe(MAX_ROWS)
    expect(rowsFor('x\n'.repeat(40))).toBe(MAX_ROWS)
  })

  test('preview: short commands whole, long ones cut to their first lines with the rest counted', () => {
    expect(previewOf('a\nb\nc', false)).toEqual({ text: 'a\nb\nc', hidden: 0 })
    expect(previewOf('a\nb\nc\nd', false)).toEqual({ text: 'a\nb\nc', hidden: 1 })
    expect(previewOf('a\nb\nc\nd', true)).toEqual({ text: 'a\nb\nc\nd', hidden: 0 })
    // A trailing newline is not a line of its own.
    expect(previewOf('a\nb\nc\n', false)).toEqual({ text: 'a\nb\nc', hidden: 0 })
    expect(PREVIEW_LINES).toBe(3)
  })
})
