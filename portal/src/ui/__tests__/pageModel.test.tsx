/** The app's page model in the kit: panels of cards, header tabs and search, the day feed, setting rows. */
import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, test, vi } from 'vitest'

import { Card } from '../Card'
import { dayLabel } from '../dates'
import { Feed } from '../Feed'
import { HeaderTabs } from '../HeaderTabs'
import { Panel } from '../Panel'
import { SearchTool } from '../SearchTool'
import { SettingRow } from '../SettingRow'

describe('Panel and Card', () => {
  test('a panel names its kind and count and lists its cards', () => {
    render(
      <MemoryRouter>
        <Panel title="Admins" count="2 people">
          <Card name="Ada Lovelace" description="ada@x.io" meta={['Active 2 h ago', null, 'Joined 1 Dec 2026']} to="/team/a" />
          <Card name="Bob" />
        </Panel>
      </MemoryRouter>,
    )
    const panel = screen.getByRole('region', { name: 'Admins' })
    expect(panel).toHaveTextContent('2 people')
    expect(within(panel).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.getByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', '/team/a')
    expect(screen.getByText('AL')).toBeInTheDocument()
    // Empty meta words are dropped, not rendered as gaps.
    expect(screen.getByRole('listitem', { name: 'Ada Lovelace' }).querySelectorAll('.card-meta span')).toHaveLength(2)
  })

  test('a failure states its reason on the card, and actions sit beside the name', async () => {
    const onClick = vi.fn()
    render(<Card name="gpu-1" problem="No response within 3s" actions={<button onClick={onClick}>Test</button>} />)
    expect(screen.getByText('No response within 3s')).toHaveClass('card-problem')
    await userEvent.click(screen.getByRole('button', { name: 'Test' }))
    expect(onClick).toHaveBeenCalled()
  })
})

describe('HeaderTabs', () => {
  test('one is pressed, each shows its count, and choosing reports it', async () => {
    const onChange = vi.fn()
    render(<HeaderTabs label="Show" value="all" onChange={onChange} tabs={[{ value: 'all', label: 'All', count: 7 }, { value: 'invited', label: 'Invited', count: 2 }]} />)
    expect(screen.getByRole('button', { name: /All/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /Invited/ })).toHaveTextContent('2')
    await userEvent.click(screen.getByRole('button', { name: /Invited/ }))
    expect(onChange).toHaveBeenCalledWith('invited')
  })
})

describe('SearchTool', () => {
  test('opens from its icon, filters as typed, and Escape clears and closes it', async () => {
    function Harness() {
      const [q, setQ] = useState('')
      return (
        <>
          <SearchTool value={q} onChange={setQ} />
          <output>{q}</output>
        </>
      )
    }
    render(<Harness />)
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    const box = screen.getByRole('textbox', { name: 'Search' })
    expect(box).toHaveFocus()
    await userEvent.type(box, 'ada')
    expect(screen.getByRole('status')).toHaveTextContent('ada')
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByRole('status')).toHaveTextContent('')
    await userEvent.type(box, 'x{Escape}')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('')
  })
})

describe('Feed', () => {
  test('days read Today, Yesterday, then the date', () => {
    const now = new Date('2026-12-01T15:00:00')
    expect(dayLabel('2026-12-01T09:00:00', now)).toBe('Today')
    expect(dayLabel('2026-11-30T23:00:00', now)).toBe('Yesterday')
    expect(dayLabel('2026-11-20T10:00:00', now)).toBe('20 Nov 2026')
  })

  test('groups rows by day in order, and opens one to its detail', async () => {
    const onToggle = vi.fn()
    const today = new Date().toISOString()
    const { rerender } = render(
      <Feed
        label="Activity"
        onToggle={onToggle}
        items={[
          { id: 'a', at: today, badge: '•', title: 'Ada created a group', detail: <p>raw a</p> },
          { id: 'b', at: today, badge: '•', title: 'Bob signed in' },
          { id: 'c', at: '2026-01-03T10:00:00Z', badge: '•', title: 'Old thing', detail: <p>raw c</p> },
        ]}
      />,
    )
    const days = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(days).toEqual(['Today', '3 Jan 2026'])
    expect(screen.queryByText('raw a')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Ada created a group/ }))
    expect(onToggle).toHaveBeenCalledWith('a')
    // A row with nothing behind it cannot be opened.
    expect(screen.getByRole('button', { name: /Bob signed in/ })).toBeDisabled()
    rerender(
      <Feed label="Activity" open="a" onToggle={onToggle} items={[{ id: 'a', at: today, badge: '•', title: 'Ada created a group', detail: <p>raw a</p> }]} />,
    )
    expect(screen.getByText('raw a')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Ada created a group/ })).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('SettingRow', () => {
  test('label and hint on the left, the control and its Saved tick on the right', () => {
    render(<SettingRow label="Stop if it repeats" hint="Ends a loop early" control={<button>toggle</button>} saved error="Not saved" />)
    expect(screen.getByText('Stop if it repeats')).toBeInTheDocument()
    expect(screen.getByText('Saved')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Not saved')
  })
})
