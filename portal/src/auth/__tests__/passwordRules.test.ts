import { describe, expect, test } from 'vitest'
import { MAX_PASSWORD_BYTES, missingPasswordRules, PASSWORD_TOO_LONG, passwordTooLong } from '../passwordRules'

describe('missingPasswordRules', () => {
  test('an empty password reports nothing yet', () => {
    expect(missingPasswordRules('')).toEqual([])
  })

  test('a strong password breaks no rule', () => {
    expect(missingPasswordRules('Str0ng!Pass')).toEqual([])
  })

  test('names each broken rule', () => {
    expect(missingPasswordRules('abc')).toEqual([
      'At least 8 characters',
      'One uppercase letter',
      'One digit',
      'One special character',
    ])
  })
})

describe('passwordTooLong', () => {
  test('the limit is the 72 bytes the server hashes, and the sentence says so', () => {
    expect(MAX_PASSWORD_BYTES).toBe(72)
    expect(PASSWORD_TOO_LONG).toContain('72')
  })

  test('72 bytes are not too long; one more byte is', () => {
    const atTheLimit = 'Aa1!' + 'x'.repeat(68)

    expect(passwordTooLong(atTheLimit)).toBe(false)
    expect(passwordTooLong(atTheLimit + 'x')).toBe(true)
  })

  test('it counts bytes, not characters: 38 wide letters are 72 bytes', () => {
    const wide = 'Aa1!' + 'é'.repeat(34)

    expect(wide).toHaveLength(38)
    expect(passwordTooLong(wide)).toBe(false)
    expect(passwordTooLong(wide + 'x')).toBe(true)
  })

  test('an empty password is not too long', () => {
    expect(passwordTooLong('')).toBe(false)
  })
})
