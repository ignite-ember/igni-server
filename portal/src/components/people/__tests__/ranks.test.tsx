import { render, screen } from '@testing-library/react'
import { describe, expect, test } from 'vitest'

import { RankChip, RankPip } from '../Insignia'
import { RANKS, rankOf, type Rank } from '../ranks'

const ALL: Rank[] = ['super_admin', 'admin', 'member', 'invited', 'password']

describe('rank insignia', () => {
  test('every rank has an icon, a hue and a label, and no two share an icon or a hue', () => {
    for (const rank of ALL) {
      expect(RANKS[rank].icon, rank).toBeTruthy()
      expect(RANKS[rank].hue, rank).toMatch(/^var\(--rank-/)
      expect(RANKS[rank].label, rank).toBeTruthy()
    }
    expect(new Set(ALL.map((r) => RANKS[r].icon)).size).toBe(ALL.length)
    expect(new Set(ALL.map((r) => RANKS[r].hue)).size).toBe(ALL.length)
    expect(Object.keys(RANKS).sort()).toEqual([...ALL].sort())
  })

  test("an account's state wins over its role; super admin over admin", () => {
    expect(rankOf({ role: 'admin', status: 'invited' })).toBe('invited')
    expect(rankOf({ role: 'admin', status: 'active', must_change_password: true }, true)).toBe('password')
    expect(rankOf({ role: 'member', status: 'active' }, true)).toBe('super_admin')
    expect(rankOf({ role: 'admin', status: 'active' })).toBe('admin')
    expect(rankOf({ role: 'member', status: 'active' })).toBe('member')
  })

  test('the pip names its rank, never colour alone', () => {
    render(<RankPip rank="invited" />)
    const pip = screen.getByRole('img', { name: 'Invited, has not joined yet' })
    expect(pip).toHaveAttribute('title', 'Invited, has not joined yet')
  })

  test('the quiet default has no chip; the others echo the pip', () => {
    const { container, rerender } = render(<RankChip rank="member" />)
    expect(container).toBeEmptyDOMElement()
    rerender(<RankChip rank="admin" />)
    expect(screen.getByText('Admin')).toHaveClass('rank-chip')
  })
})
