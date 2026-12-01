/** The one button: `primary` is the inverse of the page, never orange; validate on submit rather than disabling. */

import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'danger-solid' | 'ghost' | 'icon'

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: ButtonVariant
  size?: 'sm' | 'md'
  /** Drawn before the label; the whole content of an `icon` button. */
  icon?: ReactNode
  /** Spinner in place of the icon; the button keeps its width and is not clickable. */
  busy?: boolean
  block?: boolean
  /** Accessible name; required for `icon`. */
  label?: string
  children?: ReactNode
  ref?: Ref<HTMLButtonElement>
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  busy = false,
  block = false,
  label,
  className,
  disabled,
  type = 'button',
  title,
  children,
  ...rest
}: ButtonProps) {
  const lead = busy ? <span className="ui-spinner" aria-hidden="true" /> : icon
  const classes = ['button', `button--${variant}`, `button--${size}`, block && 'button--block', className]
    .filter(Boolean)
    .join(' ')
  return (
    <button
      {...rest}
      type={type}
      className={classes}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      aria-label={label ?? rest['aria-label']}
      title={title ?? (variant === 'icon' ? label : undefined)}
    >
      {variant === 'icon' ? (lead ?? children) : (
        <>
          {lead}
          {children}
        </>
      )}
    </button>
  )
}
