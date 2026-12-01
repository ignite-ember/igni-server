/** Text controls on the inset fill: input, textarea, select, password with an eye, a six-digit code. */

import { forwardRef, useState, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

import { Button } from './Button'
import { Icon } from './Icon'

type InputProps = InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }

export const TextInput = forwardRef<HTMLInputElement, InputProps>(function TextInput({ mono, className, ...rest }, ref) {
  return <input ref={ref} {...rest} className={['panel-input', 'input', mono && 'input--mono', className].filter(Boolean).join(' ')} />
})

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & { mono?: boolean }

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea({ mono, className, ...rest }, ref) {
  return (
    <textarea ref={ref} {...rest} className={['ui-textarea', mono && 'textarea--mono', className].filter(Boolean).join(' ')} />
  )
})

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select(
  { className, ...rest },
  ref,
) {
  return <select ref={ref} {...rest} className={['ui-select', className].filter(Boolean).join(' ')} />
})

/** A password field with a show/hide toggle. */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(function PasswordInput(props, ref) {
  const [shown, setShown] = useState(false)
  return (
    <span className="input-wrap">
      <TextInput ref={ref} {...props} type={shown ? 'text' : 'password'} />
      <Button
        variant="icon"
        size="sm"
        label={shown ? 'Hide what you typed' : 'Show what you typed'}
        aria-pressed={shown}
        onClick={() => setShown((s) => !s)}
        icon={<Icon name={shown ? 'eyeOff' : 'eye'} />}
      />
    </span>
  )
})

interface CodeInputProps extends Omit<InputProps, 'onChange' | 'value'> {
  value: string
  onChange: (value: string) => void
  /** Called once the sixth digit is typed. */
  onComplete?: (value: string) => void
}

/** Six digits, numeric keyboard, one-time-code autofill. */
export const CodeInput = forwardRef<HTMLInputElement, CodeInputProps>(function CodeInput(
  { value, onChange, onComplete, className, ...rest },
  ref,
) {
  return (
    <TextInput
      ref={ref}
      {...rest}
      value={value}
      inputMode="numeric"
      autoComplete="one-time-code"
      maxLength={6}
      className={['input--code', className].filter(Boolean).join(' ')}
      onChange={(e) => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 6)
        onChange(digits)
        if (digits.length === 6 && value.length !== 6) onComplete?.(digits)
      }}
    />
  )
})
