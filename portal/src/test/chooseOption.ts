import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

type Choice = string | RegExp

function matches(row: HTMLElement, choice: Choice): boolean {
  const text = row.textContent?.trim() ?? ''
  return typeof choice === 'string' ? text === choice || row.dataset.value === choice : choice.test(text)
}

/** The rows a Select offers: opens it, reads them, closes it again. */
export async function optionsOf(trigger: HTMLElement): Promise<HTMLElement[]> {
  await userEvent.click(trigger)
  const rows = within(await screen.findByRole('listbox')).getAllByRole('option')
  await userEvent.keyboard('{Escape}')
  return rows
}

/** Picks a row in the portal's Select (the app's picker), by its label, its value or a pattern, the way a person does; waits for it to be offered. */
export async function chooseOption(trigger: HTMLElement, choice: Choice): Promise<void> {
  await waitFor(async () => {
    await userEvent.click(trigger)
    const rows = within(await screen.findByRole('listbox')).getAllByRole('option')
    const row = rows.find((r) => matches(r, choice))
    if (!row) {
      await userEvent.keyboard('{Escape}')
      throw new Error(`No option ${String(choice)} in ${rows.map((r) => r.textContent).join(', ')}`)
    }
    await userEvent.click(row)
  })
}

/** Whether any Select on the page offers this row now. */
export async function isOffered(choice: Choice): Promise<boolean> {
  for (const trigger of screen.queryAllByRole('combobox')) {
    if (trigger.tagName !== 'BUTTON' || (trigger as HTMLButtonElement).disabled) continue
    if ((await optionsOf(trigger)).some((r) => matches(r, choice))) return true
  }
  return false
}

/** Waits until some Select on the page offers this row. */
export async function offered(choice: Choice): Promise<void> {
  await waitFor(async () => {
    if (!(await isOffered(choice))) throw new Error(`Nothing offers ${String(choice)}`)
  })
}
