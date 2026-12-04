/**
 * The app's own picker in place of the OS's <select>: a field-shaped
 * trigger and the app's `.control-menu` list, the chosen row ticked in
 * orange. Written with <option> children and an `onChange(e)` whose
 * `e.target.value` is the choice, like a native select. ARIA: a
 * select-only combobox opening a listbox.
 */

import {
  Children,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import { Icon } from './Icon'
import { FLOATING_Z, useFloating } from './useFloating'

export interface SelectChange {
  target: { value: string }
  currentTarget: { value: string }
}

export interface SelectProps {
  value?: string | number
  defaultValue?: string | number
  onChange?: (event: SelectChange) => void
  children?: ReactNode
  disabled?: boolean
  id?: string
  name?: string
  className?: string
  style?: CSSProperties
  required?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'true' | 'false'
}

interface Option {
  value: string
  label: ReactNode
  text: string
  disabled: boolean
}

function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (isValidElement(node)) return textOf((node.props as { children?: ReactNode }).children)
  return ''
}

/** The <option> elements among the children, through fragments and arrays. */
function optionsOf(children: ReactNode): Option[] {
  const found: Option[] = []
  Children.toArray(children).forEach((child) => {
    if (!isValidElement(child)) return
    const el = child as ReactElement<{ value?: string | number; children?: ReactNode; disabled?: boolean }>
    if (el.type === 'option') {
      const text = textOf(el.props.children)
      found.push({ value: String(el.props.value ?? text), label: el.props.children, text, disabled: !!el.props.disabled })
    } else if (el.props.children !== undefined) {
      found.push(...optionsOf(el.props.children))
    }
  })
  return found
}

export const Select = forwardRef<HTMLButtonElement, SelectProps>(function Select(
  { value, defaultValue, onChange, children, disabled, id, name, className, style, required, ...aria },
  ref,
) {
  const auto = useId()
  const triggerId = id ?? `${auto}-select`
  const listId = `${auto}-list`
  const options = optionsOf(children)
  const [own, setOwn] = useState(String(defaultValue ?? options[0]?.value ?? ''))
  const current = value !== undefined ? String(value) : own
  const chosen = options.find((o) => o.value === current) ?? options[0]
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  // Drawn on the page's top layer, so a card, table or dialog that clips its overflow cannot cut it.
  const floating = useFloating(triggerRef, listRef, open, { align: 'start', width: 'min' })

  // Focus waits until the list is placed: a browser does not focus an element that is still hidden.
  const placed = open && floating.position === 'fixed'
  useEffect(() => {
    if (!placed) return
    const list = listRef.current
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]') ?? list?.querySelector<HTMLElement>('[role="option"]:not(:disabled)')
    selected?.focus()
  }, [placed])

  const close = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }

  const pick = (option: Option) => {
    if (option.disabled) return
    if (value === undefined) setOwn(option.value)
    close()
    if (option.value !== current) onChange?.({ target: { value: option.value }, currentTarget: { value: option.value } })
  }

  const onListKey = (e: React.KeyboardEvent) => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="option"]:not(:disabled)') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[Math.min(at + 1, items.length - 1)]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[Math.max(at - 1, 0)]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      items[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      items[items.length - 1]?.focus()
    } else if (e.key === 'Tab') {
      close(false)
    } else if (e.key.length === 1 && /\S/.test(e.key)) {
      // Type-ahead: the next row starting with that letter.
      const letter = e.key.toLowerCase()
      const next = [...items.slice(at + 1), ...items.slice(0, at + 1)].find((el) => el.textContent?.trim().toLowerCase().startsWith(letter))
      next?.focus()
    }
  }

  return (
    <span className={['select', className].filter(Boolean).join(' ')} style={style}>
      <button
        ref={(node) => {
          triggerRef.current = node
          if (typeof ref === 'function') ref(node)
          else if (ref) ref.current = node
        }}
        type="button"
        id={triggerId}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-required={required || undefined}
        {...aria}
        disabled={disabled}
        className="ui-select select-trigger"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            close()
          }
        }}
      >
        <span className="select-value">{chosen?.label}</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {name && <input type="hidden" name={name} value={current} />}
      {open && createPortal(
        <>
          <div className="control-menu-backdrop" style={{ zIndex: FLOATING_Z - 1 }} onClick={() => close(false)} />
          <div ref={listRef} id={listId} role="listbox" aria-labelledby={aria['aria-label'] ? undefined : triggerId} aria-label={aria['aria-label']} className="control-menu select-menu" style={floating} onKeyDown={onListKey}>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="option"
                tabIndex={-1}
                data-value={o.value}
                aria-selected={o.value === current}
                disabled={o.disabled}
                className={o.value === current ? 'control-menu-item active' : 'control-menu-item'}
                onClick={() => pick(o)}
              >
                <span className="control-menu-item-label">{o.label}</span>
                {o.value === current && <Icon name="check" size={12} />}
              </button>
            ))}
          </div>
        </>,
        document.body,
      )}
    </span>
  )
})
