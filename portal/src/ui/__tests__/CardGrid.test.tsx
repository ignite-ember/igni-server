/**
 * The card grid flows: cards go left, right, left… in reading order, each
 * keeping its own height, and stay one list in that order for the keyboard
 * and a screen reader.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Card } from '../Card'
import { CardGrid } from '../CardGrid'
import { Panel } from '../Panel'

const NAMES = ['Ada', 'Bob', 'Cy', 'Dee', 'Eve']

function phone(narrow: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width: 640px') ? narrow : false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}

function grid() {
  return render(
    <MemoryRouter>
      <CardGrid label="People">
        {NAMES.map((name) => (
          <Card key={name} name={name} to={`/people/${name}`} />
        ))}
      </CardGrid>
    </MemoryRouter>,
  )
}

function cellsOf(list: HTMLElement): HTMLElement[] {
  return Array.from(list.children) as HTMLElement[]
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('CardGrid', () => {
  test('one list of the cards, in reading order', () => {
    grid()
    const list = screen.getByRole('list', { name: 'People' })
    expect(within(list).getAllByRole('listitem').map((item) => item.getAttribute('aria-label'))).toEqual(NAMES)
    // The cells between the list and its cards are not in the accessibility tree.
    for (const cell of cellsOf(list)) expect(cell).toHaveAttribute('role', 'none')
  })

  test('two columns, round-robin: card 0 left, card 1 right, and so on', () => {
    phone(false)
    grid()
    const list = screen.getByRole('list', { name: 'People' })
    expect(list).toHaveAttribute('data-columns', '2')
    expect(cellsOf(list).map((cell) => cell.style.gridColumn)).toEqual(['1', '2', '1', '2', '1'])
  })

  test('one column on a phone', () => {
    phone(true)
    grid()
    const list = screen.getByRole('list', { name: 'People' })
    expect(list).toHaveAttribute('data-columns', '1')
    expect(cellsOf(list).map((cell) => cell.style.gridColumn)).toEqual(['1', '1', '1', '1', '1'])
  })

  test('each card keeps its own height: a tall one spans only its own column', () => {
    const heights: Record<string, number> = { Ada: 100, Bob: 300, Cy: 120, Dee: 80, Eve: 90 }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const name = this.querySelector('[role="listitem"]')?.getAttribute('aria-label') ?? ''
      return { height: heights[name] ?? 0, width: 400, top: 0, left: 0, right: 400, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect
    })
    const real = window.getComputedStyle
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
      const style = real(el)
      if (el.getAttribute('role') !== 'list') return style
      return new Proxy(style, {
        get: (target, key) => {
          if (key === 'columnGap') return '10px'
          const value = Reflect.get(target, key)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    })

    grid()

    const list = screen.getByRole('list', { name: 'People' })
    expect(list).toHaveAttribute('data-flow', 'measured')
    // Its height and the gap below it, in 1px rows — Bob's tall card does not make Ada's taller.
    expect(cellsOf(list).map((cell) => cell.style.gridRowEnd)).toEqual(['span 110', 'span 310', 'span 130', 'span 90', 'span 100'])
  })

  test('without a layout (nothing measured) the cards keep their natural rows', () => {
    grid()
    const list = screen.getByRole('list', { name: 'People' })
    expect(list).toHaveAttribute('data-flow', 'natural')
    expect(cellsOf(list).every((cell) => cell.style.gridRowEnd === '')).toBe(true)
  })

  test('the tab order follows the reading order, not the columns', async () => {
    grid()
    for (const name of NAMES) {
      await userEvent.tab()
      expect(screen.getByRole('link', { name })).toHaveFocus()
    }
  })

  test("a panel's grid is the same flow, named by the panel's title", () => {
    render(
      <MemoryRouter>
        <Panel title="Admins" layout="grid">
          <Card name="Ada" />
          <Card name="Bob" />
          <Card name="Cy" />
        </Panel>
      </MemoryRouter>,
    )
    const list = screen.getByRole('list', { name: 'Admins' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    expect(cellsOf(list).map((cell) => cell.style.gridColumn)).toEqual(['1', '2', '1'])
  })
})
