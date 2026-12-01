/** Stacked choice cards, each a title and a one-line explanation. */

import { useId, type ReactNode } from 'react'

export interface RadioCardOption<V extends string> {
  value: V
  title: ReactNode
  description?: ReactNode
  /** Accessible name when it must differ from the visible title. */
  label?: string
}

interface RadioCardsProps<V extends string> {
  legend: string
  value: V
  options: RadioCardOption<V>[]
  onChange: (value: V) => void
  disabled?: boolean
}

export function RadioCards<V extends string>({ legend, value, options, onChange, disabled }: RadioCardsProps<V>) {
  const name = useId()
  return (
    <fieldset className="radio-cards" disabled={disabled}>
      <legend className="ui-visually-hidden">{legend}</legend>
      {options.map((option) => (
        <label key={option.value} className="radio-card">
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            aria-label={option.label}
            onChange={() => onChange(option.value)}
          />
          <span>
            <span className="radio-card-title">{option.title}</span>
            {option.description && <span className="radio-card-desc">{option.description}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
