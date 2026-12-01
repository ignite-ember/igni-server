/** The setup checklist: what is left first with its action, done steps after with a green check, folded when complete. */
import { describe, expect, test } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { renderWithProviders } from '../../../test/render'
import { type ChecklistItem, SetupChecklist } from '../SetupChecklist'

const step = (id: string, done: boolean | null, extra: Partial<ChecklistItem> = {}): ChecklistItem => ({
  id,
  title: `Step ${id}`,
  hint: `Hint ${id}`,
  icon: 'sparkle',
  to: `/${id}`,
  action: `Do ${id}`,
  done,
  ...extra,
})

const APP = step('app', null, { to: undefined, href: 'https://igni.sh/download', action: 'Download' })

describe('SetupChecklist', () => {
  test('steps to do come first with their one action; done ones follow with a check and no action', () => {
    renderWithProviders(<SetupChecklist title="Set up Demo" items={[step('a', true), step('b', false), APP, step('c', false)]} />)
    const rows = within(screen.getByRole('list', { name: 'Setup steps' })).getAllByRole('listitem')
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['Step b', 'Step c', 'Step app', 'Step a'])
    expect(rows.map((r) => r.getAttribute('data-state'))).toEqual(['todo', 'todo', 'each', 'done'])
    expect(within(rows[0]).getByRole('link', { name: 'Do b' })).toHaveAttribute('href', '/b')
    expect(within(rows[0]).getByText(/\(to do\)/)).toBeInTheDocument()
    expect(within(rows[3]).queryByRole('link')).not.toBeInTheDocument()
    expect(within(rows[3]).getByText('Done')).toBeInTheDocument()
    expect(within(rows[3]).getByText(/\(done\)/)).toBeInTheDocument()
    expect(rows[3]).toHaveAttribute('data-done', 'true')
    expect(rows[0]).toHaveAttribute('data-done', 'false')
    expect(rows[3].querySelector('.checklist-mark svg')).not.toBeNull()
    expect(rows[0].querySelector('.checklist-mark svg')).toBeNull()
  })

  test("each person's step is not ticked or counted, and opens in a new tab", () => {
    renderWithProviders(<SetupChecklist title="Set up Demo" items={[step('a', true), step('b', false), APP]} />)
    expect(screen.getByText('1 of 2 done')).toBeInTheDocument()
    const row = screen.getByRole('listitem', { name: 'Step app' })
    expect(row).not.toHaveAttribute('data-done')
    expect(within(row).getByText('Each person')).toBeInTheDocument()
    const link = within(row).getByRole('link', { name: 'Download' })
    expect(link).toHaveAttribute('href', 'https://igni.sh/download')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  test('complete: one line with the check, and the steps one click away and back', async () => {
    renderWithProviders(<SetupChecklist title="Set up Demo" items={[step('a', true), step('b', true), APP]} />)
    const line = screen.getByTestId('setup-complete')
    expect(line).toHaveTextContent('Setup complete')
    expect(screen.queryByRole('list', { name: 'Setup steps' })).not.toBeInTheDocument()
    await userEvent.click(within(line).getByRole('button', { name: 'Show steps' }))
    expect(screen.getByRole('list', { name: 'Setup steps' })).toBeInTheDocument()
    expect(screen.getByText('2 of 2 done')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Hide steps' }))
    expect(screen.getByTestId('setup-complete')).toBeInTheDocument()
  })
})
