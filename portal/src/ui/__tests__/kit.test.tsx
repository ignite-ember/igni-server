/**
 * The kit's behaviour: what each component promises a page, asserted so
 * that removing the promise fails a test.
 */
import { useRef, useState } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { Button } from '../Button'
import { ConfirmDialog } from '../ConfirmDialog'
import { Dialog } from '../Dialog'
import { Field } from '../Field'
import { CodeInput, PasswordInput, TextInput } from '../inputs'
import { Menu, type MenuEntry } from '../Menu'
import { Select } from '../Select'
import { PageShell } from '../PageShell'
import { RadioCards } from '../RadioCards'
import { Switch } from '../Switch'
import { Table } from '../Table'
import { Tabs } from '../Tabs'
import { ToastProvider } from '../ToastProvider'
import { useToast } from '../useToast'
import { initialsOf } from '../initials'
import { formatDay, formatRelative } from '../dates'
import { applyThemePreference, readThemePreference, storeThemePreference, THEME_STORAGE_KEY } from '../themePreference'

afterEach(() => {
  vi.useRealTimers()
})

describe('Button', () => {
  test('busy disables it, marks it busy and keeps the label', async () => {
    const onClick = vi.fn()
    render(<Button busy onClick={onClick}>Save</Button>)
    const button = screen.getByRole('button', { name: 'Save' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  test('primary is the inverse variant, an icon button is named by its label', () => {
    render(
      <>
        <Button variant="primary">Go</Button>
        <Button variant="icon" label="More actions" icon={<span>…</span>} />
      </>,
    )
    expect(screen.getByRole('button', { name: 'Go' })).toHaveClass('button--primary')
    expect(screen.getByRole('button', { name: 'More actions' })).toHaveAttribute('title', 'More actions')
  })
})

describe('Field', () => {
  test('labels the control, describes it by hint and error, and marks it invalid', () => {
    render(
      <Field label="Email" hint="Your work address" error="Enter your email">
        <TextInput />
      </Field>,
    )
    const input = screen.getByLabelText('Email')
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Your work address Enter your email')
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your email')
  })

  test('without an error the control is not invalid', () => {
    render(
      <Field label="Name">
        <TextInput />
      </Field>,
    )
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-invalid', 'true')
  })
})

describe('inputs', () => {
  test('the password eye shows and hides the text, and says which', async () => {
    render(<PasswordInput aria-label="Password" />)
    const input = screen.getByLabelText('Password')
    expect(input).toHaveAttribute('type', 'password')
    const eye = screen.getByRole('button', { name: 'Show what you typed' })
    expect(eye).toHaveAttribute('aria-pressed', 'false')
    await userEvent.click(eye)
    expect(input).toHaveAttribute('type', 'text')
    expect(screen.getByRole('button', { name: 'Hide what you typed' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('the code input keeps digits only and completes on the sixth', async () => {
    const onComplete = vi.fn()
    function Harness() {
      const [v, setV] = useState('')
      return <CodeInput aria-label="Code" value={v} onChange={setV} onComplete={onComplete} />
    }
    render(<Harness />)
    const input = screen.getByLabelText('Code')
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(input).toHaveAttribute('inputmode', 'numeric')
    await userEvent.type(input, '12a34')
    expect(input).toHaveValue('1234')
    expect(onComplete).not.toHaveBeenCalled()
    await userEvent.type(input, '56')
    expect(onComplete).toHaveBeenCalledTimes(1)
    expect(onComplete).toHaveBeenCalledWith('123456')
  })
})

describe('Switch', () => {
  test('reports the next value and shows the tick only when saved', async () => {
    const onChange = vi.fn()
    const { rerender } = render(<Switch checked={false} onChange={onChange} label="Internet access" />)
    const sw = screen.getByRole('switch', { name: 'Internet access' })
    expect(sw).toHaveAttribute('aria-checked', 'false')
    expect(screen.queryByText('Saved')).not.toBeInTheDocument()
    await userEvent.click(sw)
    expect(onChange).toHaveBeenCalledWith(true)
    rerender(<Switch checked onChange={onChange} label="Internet access" saved />)
    expect(sw).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByText('Saved')).toBeInTheDocument()
  })
})

describe('RadioCards', () => {
  test('one is checked and choosing another reports it', async () => {
    const onChange = vi.fn()
    render(
      <RadioCards
        legend="Start from"
        value="copy"
        onChange={onChange}
        options={[
          { value: 'copy', title: 'Copy an existing group' },
          { value: 'empty', title: 'Start empty', description: 'Members get nothing' },
        ]}
      />,
    )
    expect(screen.getByRole('radio', { name: /Copy an existing group/ })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: /Start empty/ }))
    expect(onChange).toHaveBeenCalledWith('empty')
  })
})

describe('Dialog', () => {
  test('focus starts on the first field, Escape closes, focus returns to the opener', async () => {
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open && (
            <Dialog title="Add people" onClose={() => setOpen(false)} footer={<button>Send</button>}>
              <input aria-label="Emails" />
            </Dialog>
          )}
        </>
      )
    }
    render(<Harness />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    expect(screen.getByRole('dialog', { name: 'Add people' })).toBeInTheDocument()
    expect(screen.getByLabelText('Emails')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  test('Tab wraps inside the dialog', async () => {
    render(
      <Dialog title="T" onClose={() => undefined} footer={<><button>One</button><button>Two</button></>} />,
    )
    const one = screen.getByRole('button', { name: 'One' })
    const two = screen.getByRole('button', { name: 'Two' })
    expect(one).toHaveFocus()
    await userEvent.tab()
    expect(two).toHaveFocus()
    await userEvent.tab()
    expect(one).toHaveFocus()
    await userEvent.tab({ shift: true })
    expect(two).toHaveFocus()
  })

  test('while busy, Escape does not close', async () => {
    const onClose = vi.fn()
    render(<Dialog title="T" onClose={onClose} busy footer={<button>x</button>} />)
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('ConfirmDialog', () => {
  test('is an alertdialog that names the consequence; Cancel does nothing else', async () => {
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog
        title='Revoke "CI runner"?'
        consequence="Anything using it stops working within minutes."
        confirmLabel="Revoke key"
        danger
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    )
    const dialog = screen.getByRole('alertdialog', { name: 'Revoke "CI runner"?' })
    expect(dialog).toHaveTextContent('Anything using it stops working within minutes.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
  })

  test('confirm runs the action once', async () => {
    const onConfirm = vi.fn()
    render(<ConfirmDialog title="Delete?" consequence="Gone." confirmLabel="Delete" onConfirm={onConfirm} onCancel={() => undefined} />)
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  test('Escape cancels', async () => {
    const onCancel = vi.fn()
    render(<ConfirmDialog title="Delete?" consequence="Gone." confirmLabel="Delete" onConfirm={() => undefined} onCancel={onCancel} />)
    await userEvent.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  test('type-to-confirm keeps the button off until the exact text is typed', async () => {
    const onConfirm = vi.fn()
    render(
      <ConfirmDialog title="Run everywhere?" consequence="x" confirmLabel="Run" typeToConfirm="apt upgrade" onConfirm={onConfirm} onCancel={() => undefined} />,
    )
    const run = screen.getByRole('button', { name: 'Run' })
    expect(run).toBeDisabled()
    const box = screen.getByLabelText(/to confirm/)
    await userEvent.type(box, 'apt upgrad')
    expect(run).toBeDisabled()
    await userEvent.keyboard('{Enter}')
    expect(onConfirm).not.toHaveBeenCalled()
    await userEvent.type(box, 'e')
    expect(run).toBeEnabled()
    await userEvent.click(run)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  test('a required check keeps the button off until ticked', async () => {
    const onConfirm = vi.fn()
    render(
      <ConfirmDialog title="Approve Fleet?" consequence="x" confirmLabel="Approve" requiredCheck="This matches the log" onConfirm={onConfirm} onCancel={() => undefined} />,
    )
    const approve = screen.getByRole('button', { name: 'Approve' })
    expect(approve).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'This matches the log' }))
    expect(approve).toBeEnabled()
    await userEvent.click(approve)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  test('shows an error inline', () => {
    render(<ConfirmDialog title="x" consequence="y" confirmLabel="Go" error="It failed" onConfirm={() => undefined} onCancel={() => undefined} />)
    expect(screen.getByRole('alert')).toHaveTextContent('It failed')
  })
})

function MenuHarness({ items }: { items: MenuEntry[] }) {
  return (
    <Menu
      label="Row actions"
      items={items}
      trigger={(props) => (
        <button {...props} aria-label="More">
          …
        </button>
      )}
    />
  )
}

describe('Menu', () => {
  test('is never rendered with nothing in it', () => {
    const { container } = render(<MenuHarness items={[{ kind: 'divider' }, { kind: 'label', label: 'x' }]} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
  })

  test('opens, moves with the arrows, selects, and closes back to its trigger', async () => {
    const edit = vi.fn()
    const remove = vi.fn()
    render(
      <MenuHarness
        items={[
          { label: 'Edit', onSelect: edit },
          { kind: 'divider' },
          { label: 'Remove', danger: true, onSelect: remove },
        ]}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'More' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: 'Row actions' })
    expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(within(menu).getByRole('menuitem', { name: 'Remove' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(within(menu).getByRole('menuitem', { name: 'Edit' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    await userEvent.keyboard('{Enter}')
    expect(remove).toHaveBeenCalledTimes(1)
    expect(edit).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  test('Escape and a click outside close it without selecting', async () => {
    const edit = vi.fn()
    render(
      <>
        <MenuHarness items={[{ label: 'Edit', onSelect: edit }]} />
        <p>outside</p>
      </>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    await userEvent.click(screen.getByText('outside'))
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(edit).not.toHaveBeenCalled()
  })

  test('checked items are menuitemradio with their state', async () => {
    render(
      <MenuHarness
        items={[
          { label: 'Org A', checked: true, onSelect: () => undefined },
          { label: 'Org B', checked: false, onSelect: () => undefined },
        ]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menuitemradio', { name: 'Org A' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('menuitemradio', { name: 'Org B' })).toHaveAttribute('aria-checked', 'false')
  })
})

describe('popups are never clipped by what holds them', () => {
  /** Lays the trigger out at `top` in a 600px-tall viewport; jsdom has no layout of its own. */
  function placeTrigger(name: string, top: number) {
    const trigger = screen.getByRole(name === 'More' ? 'button' : 'combobox', { name })
    trigger.getBoundingClientRect = () => ({ top, bottom: top + 30, left: 100, right: 180, width: 80, height: 30, x: 100, y: top, toJSON: () => ({}) })
    Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: 600 })
    Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 1000 })
    return trigger
  }

  test("a menu opened inside a card that clips its overflow is drawn outside the card", async () => {
    const edit = vi.fn()
    render(
      <div data-testid="card" style={{ overflow: 'hidden', height: 40 }}>
        <MenuHarness items={[{ label: 'Edit', onSelect: edit }]} />
      </div>,
    )
    await userEvent.click(placeTrigger('More', 100))
    const menu = screen.getByRole('menu', { name: 'Row actions' })

    expect(screen.getByTestId('card')).not.toContainElement(menu)
    expect(menu.style.position).toBe('fixed')
    expect(menu.style.top).toBe('136px')
    // A click on an item is not a click outside, though the menu is no longer inside the trigger's box.
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Edit' }))
    expect(edit).toHaveBeenCalledTimes(1)
  })

  test('a menu near the bottom of the screen opens upwards', async () => {
    render(<MenuHarness items={[{ label: 'Edit', onSelect: () => undefined }]} />)
    const trigger = placeTrigger('More', 560)
    const menu = (await userEvent.click(trigger), screen.getByRole('menu'))
    Object.defineProperty(menu, 'scrollHeight', { configurable: true, value: 120 })
    act(() => {
      window.dispatchEvent(new Event('resize'))
    })
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })

    expect(menu.style.top).toBe(`${560 - 6 - 120}px`)
  })

  test('a select inside a dialog opens over the dialog and chooses without closing it', async () => {
    const onChange = vi.fn()
    render(
      <Dialog title="Pick" onClose={() => undefined}>
        <Select aria-label="Mode" defaultValue="a" onChange={onChange}>
          <option value="a">Ask</option>
          <option value="b">Auto</option>
        </Select>
      </Dialog>,
    )
    await userEvent.click(placeTrigger('Mode', 200))
    const list = screen.getByRole('listbox', { name: 'Mode' })

    expect(screen.getByRole('dialog')).not.toContainElement(list)
    expect(Number(list.style.zIndex)).toBeGreaterThan(100)
    await userEvent.click(within(list).getByRole('option', { name: 'Auto' }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ target: { value: 'b' } }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  test("a select's list opens under its trigger, though unplaced it would fill the page's width", async () => {
    // The list's CSS sets `min-width: 100%`: until it is placed it is as wide as the viewport.
    const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.style.minWidth ? Math.max(parseFloat(this.style.minWidth), 120) : 1000
    })
    render(
      <Select aria-label="Model" defaultValue="a">
        <option value="a">Server default</option>
        <option value="b">gpt-5.1</option>
      </Select>,
    )
    await userEvent.click(placeTrigger('Model', 200))
    const list = screen.getByRole('listbox', { name: 'Model' })

    expect(list.style.left).toBe('100px')
    offsetWidth.mockRestore()
  })
})

describe('Tabs and Table', () => {
  test('tabs are links and mark the current one', () => {
    render(
      <MemoryRouter>
        <Tabs
          label="Compliance sections"
          current="retention"
          items={[
            { id: 'activity', label: 'Activity', to: '?tab=activity' },
            { id: 'retention', label: 'Retention', to: '?tab=retention', count: 2 },
          ]}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('link', { name: 'Activity' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: /Retention/ })).toHaveAttribute('aria-current', 'page')
  })

  test('the table renders a row per item, clicks and expands rows', async () => {
    const onRowClick = vi.fn()
    render(
      <Table
        label="Keys"
        rows={[{ id: 'a', name: 'CI runner' }, { id: 'b', name: 'Laptop' }]}
        rowKey={(r) => r.id}
        columns={[{ key: 'name', header: 'Name', render: (r) => r.name }]}
        onRowClick={onRowClick}
        expanded={(r) => (r.id === 'b' ? 'details of b' : null)}
      />,
    )
    const table = screen.getByRole('table', { name: 'Keys' })
    expect(within(table).getAllByRole('row')).toHaveLength(4)
    expect(screen.getByText('details of b')).toBeInTheDocument()
    await userEvent.click(screen.getByText('CI runner'))
    expect(onRowClick).toHaveBeenCalledWith({ id: 'a', name: 'CI runner' })
  })
})

describe('PageShell', () => {
  test('one h1, the purpose line, the actions and, on server pages, the scope strip', () => {
    render(
      <MemoryRouter>
        <PageShell title="Licence" subtitle="Your licence turns on paid extensions." actions={<button>Get a licence</button>} serverScope>
          <h2>Body</h2>
        </PageShell>
      </MemoryRouter>,
    )
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Licence')
    expect(screen.getByText('Your licence turns on paid extensions.')).toBeInTheDocument()
    expect(screen.getByText('Server settings · apply to every organisation')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Get a licence' })).toBeInTheDocument()
  })

  test('an org page has no scope strip', () => {
    render(
      <MemoryRouter>
        <PageShell title="Team" />
      </MemoryRouter>,
    )
    expect(screen.queryByText(/apply to every organisation/)).not.toBeInTheDocument()
  })

  test('Escape goes back, but not from inside a field', async () => {
    const onEscape = vi.fn()
    render(
      <MemoryRouter>
        <PageShell title="Group" onEscape={onEscape}>
          <input aria-label="Name" />
        </PageShell>
      </MemoryRouter>,
    )
    await userEvent.click(screen.getByLabelText('Name'))
    await userEvent.keyboard('{Escape}')
    expect(onEscape).not.toHaveBeenCalled()
    await userEvent.click(document.body)
    await userEvent.keyboard('{Escape}')
    expect(onEscape).toHaveBeenCalledTimes(1)
  })

  test('Escape with a picker open closes the picker and stays on the page', async () => {
    const onEscape = vi.fn()
    render(
      <MemoryRouter>
        <PageShell title="Group" onEscape={onEscape}>
          <Select aria-label="Default model" defaultValue="a">
            <option value="a">Server default</option>
            <option value="b">gpt-5.1</option>
          </Select>
        </PageShell>
      </MemoryRouter>,
    )
    const trigger = screen.getByRole('combobox', { name: 'Default model' })
    await userEvent.click(trigger)
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    // Where a browser left focus on the trigger (the list not yet shown), Escape still only closes it.
    trigger.focus()
    await userEvent.keyboard('{Escape}')

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(onEscape).not.toHaveBeenCalled()
  })
})

describe('toasts', () => {
  test('a toast appears and leaves on its own', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    function Fire() {
      const toast = useToast()
      return <button onClick={() => toast({ title: 'Invite sent' })}>fire</button>
    }
    render(
      <ToastProvider>
        <Fire />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'fire' }))
    expect(screen.getByText('Invite sent')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(5100)
    })
    expect(screen.queryByText('Invite sent')).not.toBeInTheDocument()
  })
})

describe('helpers', () => {
  test('initials come from a name or an email', () => {
    expect(initialsOf('Alex Chen')).toBe('AC')
    expect(initialsOf('dana@acme.io')).toBe('DA')
    expect(initialsOf('')).toBe('')
  })

  test('dates are day-level, relative when recent, a dash when missing', () => {
    const now = Date.parse('2026-12-01T12:00:00Z')
    expect(formatDay(null)).toBe('—')
    expect(formatDay('2026-12-01T09:00:00Z')).toBe('1 Dec 2026')
    expect(formatRelative('2026-12-01T11:59:30Z', now)).toBe('just now')
    expect(formatRelative('2026-12-01T11:55:00Z', now)).toBe('5 min ago')
    expect(formatRelative('2026-12-01T09:00:00Z', now)).toBe('3 h ago')
    expect(formatRelative('2026-11-30T12:00:00Z', now)).toBe('yesterday')
    expect(formatRelative('2026-12-04T12:00:00Z', now)).toBe('in 3 days')
    expect(formatRelative('2026-09-01T12:00:00Z', now)).toBe('1 Sept 2026')
    expect(formatRelative(undefined, now)).toBe('—')
  })
})

describe('theme preference', () => {
  test('System leaves the choice to the OS, Light and Dark set data-theme', () => {
    applyThemePreference('light')
    expect(document.documentElement).toHaveAttribute('data-theme', 'light')
    applyThemePreference('dark')
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark')
    applyThemePreference('system')
    expect(document.documentElement).not.toHaveAttribute('data-theme')
  })

  test('the choice is stored and read back; System stores nothing', () => {
    storeThemePreference('dark')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(readThemePreference()).toBe('dark')
    storeThemePreference('system')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
    expect(readThemePreference()).toBe('system')
    localStorage.setItem(THEME_STORAGE_KEY, 'neon')
    expect(readThemePreference()).toBe('system')
    localStorage.removeItem(THEME_STORAGE_KEY)
  })

})

describe('Dialog focus target', () => {
  test('an explicit initial focus wins', () => {
    function Harness() {
      const ref = useRef<HTMLButtonElement>(null)
      return (
        <Dialog title="T" onClose={() => undefined} initialFocusRef={ref} footer={<><button>A</button><button ref={ref}>B</button></>}>
          <input aria-label="field" />
        </Dialog>
      )
    }
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'B' })).toHaveFocus()
  })
})
