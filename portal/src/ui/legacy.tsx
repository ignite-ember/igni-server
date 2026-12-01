/**
 * Kit stand-ins for the slice of Primer's API the not-yet-rewritten pages
 * still speak. Every one renders kit markup on ui-css tokens, so Primer
 * itself is gone; each stand-in goes when its last page is rewritten onto
 * the kit proper (docs/PORTAL_REDESIGN.md lists them).
 */

import {
  Children,
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ComponentType,
  type ReactElement,
  type ReactNode,
} from 'react'
import { Link as RouterLink } from 'react-router-dom'

import { Button as KitButton, type ButtonVariant } from './Button'
import { ConfirmDialog } from './ConfirmDialog'
import { formatExact, formatRelative } from './dates'
import { Dialog as KitDialog } from './Dialog'
import { Icon } from './Icon'

/* eslint-disable react-refresh/only-export-components -- compound stand-ins hang their parts off the parent */

type Visual = ComponentType<{ size?: number }> | ReactElement | null | undefined

function visual(v: Visual, size = 16): ReactNode {
  if (!v) return null
  if (isValidElement(v)) return v
  const C = v as ComponentType<{ size?: number }>
  return <C size={size} />
}

const GAP: Record<string, string> = { none: '0', condensed: 'var(--space-4)', normal: 'var(--space-8)', spacious: 'var(--space-12)' }
const ALIGN: Record<string, string> = { start: 'flex-start', end: 'flex-end', center: 'center', baseline: 'baseline', stretch: 'stretch' }
const JUSTIFY: Record<string, string> = { start: 'flex-start', end: 'flex-end', center: 'center', 'space-between': 'space-between', 'space-evenly': 'space-evenly' }

type Responsive<T> = T | { narrow?: T; regular?: T; wide?: T }
function pick<T>(v: Responsive<T> | undefined): T | undefined {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const r = v as { narrow?: T; regular?: T; wide?: T }
    return r.regular ?? r.wide ?? r.narrow
  }
  return v as T | undefined
}

interface StackProps extends React.HTMLAttributes<HTMLElement> {
  direction?: Responsive<'horizontal' | 'vertical'>
  gap?: Responsive<string>
  align?: Responsive<string>
  justify?: Responsive<string>
  wrap?: Responsive<'wrap' | 'nowrap'>
  padding?: Responsive<string>
  as?: keyof React.JSX.IntrinsicElements
}

export function Stack({ direction, gap = 'normal', align, justify, wrap, padding, as = 'div', style, children, ...rest }: StackProps) {
  const Tag = as as unknown as ComponentType<React.HTMLAttributes<HTMLElement>>
  const css: CSSProperties = {
    display: 'flex',
    flexDirection: pick(direction) === 'horizontal' ? 'row' : 'column',
    gap: GAP[pick(gap) ?? 'normal'] ?? GAP.normal,
    alignItems: ALIGN[pick(align) ?? ''] ?? (pick(direction) === 'horizontal' ? undefined : 'stretch'),
    justifyContent: JUSTIFY[pick(justify) ?? ''],
    flexWrap: pick(wrap) === 'wrap' ? 'wrap' : undefined,
    padding: padding ? GAP[pick(padding) ?? 'none'] : undefined,
    minWidth: 0,
    ...style,
  }
  return (
    <Tag {...rest} style={css}>
      {children}
    </Tag>
  )
}

interface TextProps extends React.HTMLAttributes<HTMLElement> {
  as?: keyof React.JSX.IntrinsicElements
  size?: 'small' | 'medium' | 'large'
  weight?: 'light' | 'normal' | 'medium' | 'semibold'
}

export function Text({ as = 'span', size, weight, className, style, ...rest }: TextProps) {
  const Tag = as as unknown as ComponentType<React.HTMLAttributes<HTMLElement>>
  const sizeClass = size === 'small' ? 'small' : undefined
  return (
    <Tag
      {...rest}
      className={[sizeClass, className].filter(Boolean).join(' ') || undefined}
      style={{ fontWeight: weight === 'semibold' ? 600 : weight === 'medium' ? 500 : undefined, ...(as === 'p' ? { margin: 0 } : {}), ...style }}
    />
  )
}

export function Heading({ as = 'h2', variant, className, ...rest }: React.HTMLAttributes<HTMLHeadingElement> & { as?: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'; variant?: string }) {
  const Tag = as
  const size = variant === 'large' ? 'var(--text-xl)' : variant === 'small' ? 'var(--text-md)' : 'var(--text-lg)'
  return <Tag {...rest} className={className} style={{ margin: 0, fontSize: size, fontWeight: 700, ...rest.style }} />
}

type LegacyButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  variant?: 'default' | 'primary' | 'danger' | 'invisible' | 'link'
  size?: 'small' | 'medium' | 'large'
  leadingVisual?: Visual
  trailingVisual?: Visual
  trailingAction?: Visual
  block?: boolean
  loading?: boolean
  as?: unknown
  to?: string
  href?: string
  count?: number
  children?: ReactNode
}

const VARIANT: Record<string, ButtonVariant> = { default: 'secondary', primary: 'primary', danger: 'danger', invisible: 'ghost', link: 'ghost' }

export const Button = forwardRef<HTMLButtonElement, LegacyButtonProps>(function Button(
  { variant = 'default', size, leadingVisual, trailingVisual, trailingAction, block, loading, as, to, href, count, children, className, ...rest },
  ref,
) {
  const v = VARIANT[variant] ?? 'secondary'
  const sz = size === 'small' ? 'sm' : 'md'
  const body = (
    <>
      {visual(leadingVisual)}
      {children}
      {count !== undefined && <span className="count-pill">{count}</span>}
      {visual(trailingVisual)}
      {visual(trailingAction)}
    </>
  )
  const classes = ['button', `button--${v}`, `button--${sz}`, block && 'button--block', className].filter(Boolean).join(' ')
  if (to && as) {
    return (
      <RouterLink to={to} className={classes} aria-label={rest['aria-label']}>
        {body}
      </RouterLink>
    )
  }
  if (href) {
    return (
      <a href={href} className={classes} aria-label={rest['aria-label']}>
        {body}
      </a>
    )
  }
  return (
    <KitButton ref={ref} {...rest} variant={v} size={sz} block={block} busy={loading} className={className}>
      {body}
    </KitButton>
  )
})

export const IconButton = forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { icon: Visual; 'aria-label': string; variant?: string; size?: string }
>(function IconButton({ icon, variant, size, ...rest }, ref) {
  return <KitButton ref={ref} {...rest} variant={variant === 'danger' ? 'danger' : 'icon'} size={size === 'small' ? 'sm' : 'md'} label={rest['aria-label']} icon={visual(icon)} />
})

export function Link({ as, to, href, inline, muted, className, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { as?: unknown; to?: string; inline?: boolean; muted?: boolean; onClick?: () => void }) {
  void inline
  void muted
  if (as === 'button') {
    return (
      <button type="button" className={['link-button', className].filter(Boolean).join(' ')} onClick={rest.onClick as () => void}>
        {children}
      </button>
    )
  }
  if (to) {
    return (
      <RouterLink to={to} className={['text-link', className].filter(Boolean).join(' ')} target={rest.target} rel={rest.rel}>
        {children}
      </RouterLink>
    )
  }
  return (
    <a {...rest} href={href} className={['text-link', className].filter(Boolean).join(' ')}>
      {children}
    </a>
  )
}

export function Spinner({ size, ...rest }: { size?: string; 'aria-label'?: string }) {
  void size
  return <span className="ui-spinner" role={rest['aria-label'] ? 'status' : undefined} aria-label={rest['aria-label']} aria-hidden={rest['aria-label'] ? undefined : true} />
}

export function SkeletonText({ lines = 1, maxWidth }: { lines?: number; maxWidth?: number | string; size?: string }) {
  return (
    <span aria-hidden="true" style={{ display: 'block', width: '100%', maxWidth }}>
      {Array.from({ length: lines }).map((_, i) => (
        <span key={i} className="skeleton skeleton-text" />
      ))}
    </span>
  )
}

/* ── Form controls ─────────────────────────────────────────────── */

interface FieldContext {
  id: string
  disabled?: boolean
  required?: boolean
}
const FormContext = createContext<FieldContext | null>(null)

function useField(id?: string) {
  const ctx = useContext(FormContext)
  return {
    id: id ?? ctx?.id,
    disabled: ctx?.disabled,
    describedBy: ctx ? `${ctx.id}-caption ${ctx.id}-validation` : undefined,
  }
}

function isChoice(node: ReactNode): boolean {
  return isValidElement(node) && (node.type === Checkbox || node.type === Radio)
}

function FormControlRoot({ children, disabled, required, id, className }: { children: ReactNode; disabled?: boolean; required?: boolean; id?: string; className?: string }) {
  const auto = useId()
  const fieldId = id ?? auto
  const choice = Children.toArray(children).some(isChoice)
  return (
    <FormContext.Provider value={{ id: fieldId, disabled, required }}>
      <div className={[choice ? 'legacy-choice' : 'ui-field', className].filter(Boolean).join(' ')} data-disabled={disabled || undefined}>
        {children}
      </div>
    </FormContext.Provider>
  )
}

function FormLabel({ children, visuallyHidden }: { children: ReactNode; visuallyHidden?: boolean }) {
  const ctx = useContext(FormContext)
  return (
    <label className={visuallyHidden ? 'ui-visually-hidden' : 'ui-label'} htmlFor={ctx?.id}>
      {children}
      {ctx?.required && <span aria-hidden="true"> *</span>}
    </label>
  )
}

function FormCaption({ children }: { children: ReactNode }) {
  const ctx = useContext(FormContext)
  return (
    <span className="ui-hint" id={ctx ? `${ctx.id}-caption` : undefined}>
      {children}
    </span>
  )
}

function FormValidation({ children, variant = 'error' }: { children: ReactNode; variant?: 'error' | 'success' }) {
  const ctx = useContext(FormContext)
  return (
    <span className={variant === 'error' ? 'ui-error' : 'ui-hint'} id={ctx ? `${ctx.id}-validation` : undefined} role={variant === 'error' ? 'alert' : undefined}>
      {children}
    </span>
  )
}

export const FormControl = Object.assign(FormControlRoot, { Label: FormLabel, Caption: FormCaption, Validation: FormValidation })

type LegacyInputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> & {
  block?: boolean
  monospace?: boolean
  contrast?: boolean
  validationStatus?: 'error' | 'success'
  leadingVisual?: Visual | string
  trailingVisual?: Visual | string
  size?: unknown
}

export const TextInput = forwardRef<HTMLInputElement, LegacyInputProps>(function TextInput(
  { block, monospace, contrast, validationStatus, leadingVisual, trailingVisual, size, className, id, disabled, ...rest },
  ref,
) {
  void block
  void contrast
  void size
  const f = useField(id)
  const input = (
    <input
      ref={ref}
      {...rest}
      id={f.id}
      disabled={disabled ?? f.disabled}
      aria-describedby={rest['aria-describedby'] ?? f.describedBy}
      aria-invalid={validationStatus === 'error' ? true : rest['aria-invalid']}
      className={['panel-input', 'input', monospace && 'input--mono', className].filter(Boolean).join(' ')}
    />
  )
  if (!leadingVisual && !trailingVisual) return input
  const show = (v: Visual | string) => (typeof v === 'string' ? <span className="small faint">{v}</span> : visual(v))
  return (
    <span className="ui-row" style={{ gap: 'var(--space-3)' }}>
      {leadingVisual && show(leadingVisual)}
      {input}
      {trailingVisual && show(trailingVisual)}
    </span>
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { block?: boolean; resize?: string; contrast?: boolean }>(
  function Textarea({ block, resize, contrast, id, className, disabled, ...rest }, ref) {
    void block
    void contrast
    const f = useField(id)
    return (
      <textarea
        ref={ref}
        {...rest}
        id={f.id}
        disabled={disabled ?? f.disabled}
        aria-describedby={rest['aria-describedby'] ?? f.describedBy}
        className={['ui-textarea', className].filter(Boolean).join(' ')}
        style={{ resize: (resize as CSSProperties['resize']) ?? 'vertical', ...rest.style }}
      />
    )
  },
)

function SelectRoot({ block, id, className, disabled, ...rest }: React.SelectHTMLAttributes<HTMLSelectElement> & { block?: boolean }) {
  void block
  const f = useField(id)
  return <select {...rest} id={f.id} disabled={disabled ?? f.disabled} aria-describedby={rest['aria-describedby'] ?? f.describedBy} className={['ui-select', className].filter(Boolean).join(' ')} />
}

export const Select = Object.assign(SelectRoot, {
  Option: (props: React.OptionHTMLAttributes<HTMLOptionElement>) => <option {...props} />,
})

export function Checkbox({ id, disabled, ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  const f = useField(id)
  return <input type="checkbox" {...rest} id={f.id} disabled={disabled ?? f.disabled} style={{ accentColor: 'var(--accent)' }} />
}

const RadioContext = createContext<{ name: string; onChange?: (value: string | null) => void } | null>(null)

function RadioGroupRoot({ name, onChange, children }: { name: string; onChange?: (value: string | null) => void; children: ReactNode }) {
  return (
    <RadioContext.Provider value={{ name, onChange }}>
      <fieldset className="ui-field" style={{ border: 0, padding: 0, margin: 0 }}>
        {children}
      </fieldset>
    </RadioContext.Provider>
  )
}

export const RadioGroup = Object.assign(RadioGroupRoot, {
  Label: ({ children }: { children: ReactNode }) => <legend className="ui-label">{children}</legend>,
  Caption: ({ children }: { children: ReactNode }) => <span className="ui-hint">{children}</span>,
})

export function Radio({ value, checked, id, onChange, name, ...rest }: React.InputHTMLAttributes<HTMLInputElement> & { value: string }) {
  const f = useField(id)
  const group = useContext(RadioContext)
  return (
    <input
      type="radio"
      {...rest}
      id={f.id}
      name={name ?? group?.name}
      value={value}
      checked={checked}
      style={{ accentColor: 'var(--accent)' }}
      onChange={(e) => {
        onChange?.(e)
        group?.onChange?.(value)
      }}
    />
  )
}

export function ToggleSwitch({
  checked,
  onClick,
  onChange,
  disabled,
  loading,
  ...rest
}: {
  checked?: boolean
  onClick?: () => void
  onChange?: (on: boolean) => void
  disabled?: boolean
  loading?: boolean
  size?: string
  'aria-labelledby'?: string
  'aria-label'?: string
  statusLabelPosition?: string
}) {
  return (
    <button
      type="button"
      role="switch"
      className="ui-switch"
      aria-checked={!!checked}
      aria-labelledby={rest['aria-labelledby']}
      aria-label={rest['aria-label']}
      aria-busy={loading || undefined}
      disabled={disabled || loading}
      onClick={() => {
        onClick?.()
        onChange?.(!checked)
      }}
    />
  )
}

/* ── Feedback ─────────────────────────────────────────────────── */

const BANNER_TONE: Record<string, string> = { critical: 'danger', warning: 'warning', success: 'success', info: 'info', upsell: 'info' }

export function Banner({
  variant = 'info',
  title,
  description,
  children,
  onDismiss,
  hideTitle,
  primaryAction,
  secondaryAction,
}: {
  variant?: 'critical' | 'warning' | 'success' | 'info' | 'upsell'
  title?: ReactNode
  description?: ReactNode
  children?: ReactNode
  onDismiss?: () => void
  hideTitle?: boolean
  primaryAction?: ReactNode
  secondaryAction?: ReactNode
  layout?: string
}) {
  const tone = BANNER_TONE[variant] ?? 'info'
  return (
    <div className={`ui-banner legacy-banner legacy-banner--${tone}`} data-tone={tone} role={variant === 'critical' ? 'alert' : 'status'}>
      <Icon name={variant === 'critical' || variant === 'warning' ? 'alert' : variant === 'success' ? 'check' : 'info'} />
      <div className="ui-banner-body">
        {title && !hideTitle && <strong className="banner-title">{title}</strong>}
        {title && hideTitle && <span className="ui-visually-hidden">{title}</span>}
        {description && <div>{description}</div>}
        {children}
        {(primaryAction || secondaryAction) && (
          <div className="ui-row" style={{ marginTop: 'var(--space-3)' }}>
            {primaryAction}
            {secondaryAction}
          </div>
        )}
      </div>
      {onDismiss && <KitButton variant="icon" size="sm" label="Dismiss" icon={<Icon name="close" />} onClick={onDismiss} />}
    </div>
  )
}

const LABEL_TONE: Record<string, string> = { attention: 'attention', severe: 'attention', danger: 'danger', accent: 'info', sponsors: 'info', done: 'faint' }

export function Label({ variant, children, size, ...rest }: { variant?: string; size?: string; children: ReactNode; 'aria-label'?: string; title?: string }) {
  void size
  const tone = LABEL_TONE[variant ?? '']
  return (
    <span className={tone ? `hero-chip hero-chip--${tone}` : 'hero-chip'} aria-label={rest['aria-label']} title={rest.title}>
      {children}
    </span>
  )
}

export function Token({ text, title }: { text: ReactNode; title?: string; size?: string }) {
  return (
    <span className="hero-chip" title={title}>
      {text}
    </span>
  )
}

export function Truncate({ title, maxWidth, inline, children }: { title: string; maxWidth?: number | string; inline?: boolean; children: ReactNode }) {
  return (
    <span className="cell-truncate" title={title} style={{ maxWidth, display: inline ? 'inline-block' : 'block', verticalAlign: 'bottom' }}>
      {children}
    </span>
  )
}

export function RelativeTime({ datetime }: { datetime: string }) {
  return (
    <time dateTime={datetime} title={formatExact(datetime)}>
      {formatRelative(datetime)}
    </time>
  )
}

const PROGRESS_BG: Record<string, string> = { success: 'var(--success)', attention: 'var(--warning)', danger: 'var(--danger)', severe: 'var(--accent)' }

/** `bg` is a role name ("success.emphasis"); the bar paints it from the kit's tokens. */
export function ProgressBar({ progress = 0, bg = 'success.emphasis', ...rest }: { progress?: number; barSize?: string; inline?: boolean; bg?: string; 'aria-label'?: string }) {
  const width = `${Math.min(100, Math.max(0, progress))}%`
  const paint = PROGRESS_BG[bg.split('.')[0]] ?? 'var(--success)'
  return (
    <span className="ui-progress" style={{ display: 'block', minWidth: 60 }}>
      <span
        className="ui-progress-fill"
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={rest['aria-label']}
        style={{ display: 'block', width: 'var(--progress-width)', background: 'var(--progress-bg)', '--progress-width': width, '--progress-bg': paint } as CSSProperties}
      />
    </span>
  )
}

function DetailsRoot({ children, className, open, onToggle }: { children: ReactNode; className?: string; open?: boolean; onToggle?: React.ReactEventHandler<HTMLDetailsElement>; as?: unknown }) {
  return (
    <details className={['disclosure', className].filter(Boolean).join(' ')} open={open} onToggle={onToggle}>
      {children}
    </details>
  )
}

export const Details = Object.assign(DetailsRoot, {
  Summary: ({ children, className }: { children: ReactNode; className?: string }) => <summary className={className}>{children}</summary>,
})

/* ── Empty states, page header, crumbs ─────────────────────────── */

function BlankslateRoot({ children }: { children: ReactNode; spacious?: boolean; border?: boolean; narrow?: boolean }) {
  return <div className="page-empty">{children}</div>
}

export const Blankslate = Object.assign(BlankslateRoot, {
  Heading: ({ children, as: Tag = 'h2' }: { children: ReactNode; as?: 'h2' | 'h3' }) => (
    <Tag className="page-empty-title" style={{ margin: 0 }}>
      {children}
    </Tag>
  ),
  Description: ({ children }: { children: ReactNode }) => <div className="page-empty-hint">{children}</div>,
  Visual: ({ children }: { children: ReactNode }) => <span className="faint">{children}</span>,
  PrimaryAction: ({ children, href }: { children: ReactNode; href?: string }) => (
    <div className="page-empty-action">
      <a className="button button--primary" href={href}>
        {children}
      </a>
    </div>
  ),
  SecondaryAction: ({ children, href }: { children: ReactNode; href?: string }) => (
    <a className="text-link small" href={href}>
      {children}
    </a>
  ),
})

function PageHeaderRoot({ children }: { children: ReactNode; className?: string; role?: string }) {
  return <div className="legacy-page-header">{children}</div>
}

export const PageHeader = Object.assign(PageHeaderRoot, {
  TitleArea: ({ children }: { children: ReactNode; variant?: string }) => <div className="ui-row">{children}</div>,
  Title: ({ children, as = 'h2' }: { children: ReactNode; as?: 'h1' | 'h2' | 'h3' }) => {
    const Tag = as
    return <Tag className="page-title">{children}</Tag>
  },
  LeadingVisual: function LeadingVisual(props: { children?: ReactNode }) {
    void props
    return null
  },
  TrailingVisual: ({ children }: { children: ReactNode }) => <>{children}</>,
  Description: ({ children }: { children: ReactNode }) => <div className="page-subtitle">{children}</div>,
  Actions: ({ children }: { children: ReactNode }) => <div className="page-actions">{children}</div>,
  Navigation: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  ContextArea: ({ children }: { children: ReactNode }) => <div>{children}</div>,
})

function BreadcrumbsRoot({ children }: { children: ReactNode }) {
  return (
    <nav aria-label="Breadcrumbs">
      <ol className="page-crumbs">{children}</ol>
    </nav>
  )
}

export const Breadcrumbs = Object.assign(BreadcrumbsRoot, {
  Item: ({ children, href, selected }: { children: ReactNode; href?: string; selected?: boolean }) => (
    <li>{selected || !href ? <span aria-current="page">{children}</span> : <RouterLink to={href}>{children}</RouterLink>}</li>
  ),
})

/* ── Dialogs ──────────────────────────────────────────────────── */

export function ConfirmationDialog({
  title,
  children,
  onClose,
  confirmButtonContent = 'OK',
  cancelButtonContent = 'Cancel',
  confirmButtonType = 'normal',
}: {
  title: ReactNode
  children?: ReactNode
  onClose: (gesture: 'confirm' | 'cancel' | 'close-button' | 'escape') => void
  confirmButtonContent?: ReactNode
  cancelButtonContent?: ReactNode
  confirmButtonType?: 'normal' | 'primary' | 'danger'
  className?: string
  width?: string
}) {
  return (
    <ConfirmDialog
      title={title}
      consequence={children}
      confirmLabel={String(confirmButtonContent)}
      cancelLabel={String(cancelButtonContent)}
      danger={confirmButtonType === 'danger'}
      onConfirm={() => onClose('confirm')}
      onCancel={() => onClose('cancel')}
    />
  )
}

interface FooterButton {
  content: ReactNode
  buttonType?: 'default' | 'normal' | 'primary' | 'danger'
  onClick?: () => void
  disabled?: boolean
  autoFocus?: boolean
}

export function Dialog({
  title,
  subtitle,
  onClose,
  returnFocusRef,
  footerButtons,
  children,
}: {
  title: ReactNode
  subtitle?: ReactNode
  onClose: (gesture?: string) => void
  returnFocusRef?: React.RefObject<HTMLElement | null>
  footerButtons?: FooterButton[]
  children?: ReactNode
  width?: string
  height?: string
  role?: string
}) {
  return (
    <KitDialog
      title={title}
      onClose={() => onClose('close-button')}
      returnFocusRef={returnFocusRef}
      footer={
        footerButtons && (
          <>
            {footerButtons.map((b, i) => (
              <KitButton key={i} variant={b.buttonType === 'primary' ? 'primary' : b.buttonType === 'danger' ? 'danger-solid' : 'secondary'} disabled={b.disabled} onClick={b.onClick}>
                {b.content}
              </KitButton>
            ))}
          </>
        )
      }
    >
      {subtitle && <p>{subtitle}</p>}
      {children}
    </KitDialog>
  )
}

/* ── Menus ────────────────────────────────────────────────────── */

interface MenuState {
  open: boolean
  setOpen: (open: boolean) => void
  focusAnchor: () => void
  id: string
}
const MenuContext = createContext<MenuState | null>(null)
const ListContext = createContext<{ single: boolean }>({ single: false })

function ActionMenuRoot({ children, open: controlled, onOpenChange }: { children: ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const id = useId()
  const open = controlled ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
    // setOpen is stable enough for an outside-click listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  return (
    <MenuContext.Provider
      value={{
        open,
        setOpen,
        focusAnchor: () => root.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus(),
        id,
      }}
    >
      <span ref={root} className="menu-anchor">
        {children}
      </span>
    </MenuContext.Provider>
  )
}

function ActionMenuAnchor({ children }: { children: ReactElement<Record<string, unknown>> }) {
  const menu = useContext(MenuContext)!
  return cloneElement(children, {
    'aria-haspopup': 'menu',
    'aria-expanded': menu.open,
    'aria-controls': menu.open ? menu.id : undefined,
    onClick: (e: React.MouseEvent) => {
      ;(children.props.onClick as ((e: React.MouseEvent) => void) | undefined)?.(e)
      menu.setOpen(!menu.open)
    },
  })
}

function ActionMenuButton({ children, disabled, loading, size }: { children: ReactNode; disabled?: boolean; loading?: boolean; size?: string }) {
  const menu = useContext(MenuContext)!
  return (
    <KitButton
      size={size === 'small' ? 'sm' : 'md'}
      disabled={disabled}
      busy={loading}
      aria-haspopup="menu"
      aria-expanded={menu.open}
      onClick={() => menu.setOpen(!menu.open)}
    >
      {children}
      <Icon name="chevronDown" size={12} />
    </KitButton>
  )
}

function ActionMenuOverlay({ children }: { children: ReactNode; width?: string; align?: string }) {
  const menu = useContext(MenuContext)!
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (menu.open) ref.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus()
  }, [menu.open])
  if (!menu.open) return null
  const onKeyDown = (e: React.KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
    const at = items.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      menu.setOpen(false)
      menu.focusAnchor()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      items[(at + 1) % items.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      items[(at - 1 + items.length) % items.length]?.focus()
    } else if (e.key === 'Tab') {
      menu.setOpen(false)
    }
  }
  return (
    <div ref={ref} id={menu.id} role="menu" className="overflow-list menu" onKeyDown={onKeyDown}>
      {children}
    </div>
  )
}

export const ActionMenu = Object.assign(ActionMenuRoot, { Anchor: ActionMenuAnchor, Button: ActionMenuButton, Overlay: ActionMenuOverlay })

function ActionListRoot({ children, selectionVariant }: { children: ReactNode; selectionVariant?: 'single' | 'multiple' }) {
  return <ListContext.Provider value={{ single: selectionVariant === 'single' }}>{children}</ListContext.Provider>
}

const LeadingVisual = ({ children }: { children: ReactNode }) => <span className="menu-lead">{children}</span>
const TrailingVisual = ({ children }: { children: ReactNode }) => <span className="menu-trail">{children}</span>
const Description = ({ children }: { children: ReactNode; variant?: string }) => <span className="menu-item-desc">{children}</span>

function itemParts(children: ReactNode) {
  const lead: ReactNode[] = []
  const trail: ReactNode[] = []
  const desc: ReactNode[] = []
  const text: ReactNode[] = []
  Children.forEach(children, (c) => {
    if (isValidElement(c) && c.type === LeadingVisual) lead.push(c)
    else if (isValidElement(c) && c.type === TrailingVisual) trail.push(c)
    else if (isValidElement(c) && c.type === Description) desc.push(c)
    else text.push(c)
  })
  return { lead, trail, desc, text }
}

function ActionListItem({
  children,
  onSelect,
  selected,
  disabled,
  variant,
}: {
  children: ReactNode
  onSelect?: (e: React.SyntheticEvent) => void
  onClick?: (e: React.SyntheticEvent) => void
  selected?: boolean
  disabled?: boolean
  variant?: 'default' | 'danger'
}) {
  const menu = useContext(MenuContext)
  const list = useContext(ListContext)
  const { lead, trail, desc, text } = itemParts(children)
  const radio = list.single || selected !== undefined
  return (
    <button
      type="button"
      role={radio ? 'menuitemradio' : 'menuitem'}
      aria-checked={radio ? !!selected : undefined}
      aria-disabled={disabled || undefined}
      tabIndex={-1}
      className={variant === 'danger' ? 'overflow-item menu-item overflow-item-danger' : 'overflow-item menu-item'}
      onClick={(e) => {
        if (disabled) return
        menu?.setOpen(false)
        menu?.focusAnchor()
        onSelect?.(e)
      }}
    >
      {radio ? <span className="menu-check">{selected && <Icon name="check" />}</span> : lead}
      <span className="menu-item-text">
        <span>{text}</span>
        {desc}
      </span>
      {trail}
    </button>
  )
}

function ActionListLinkItem({ children, href }: { children: ReactNode; href: string }) {
  return (
    <a role="menuitem" tabIndex={-1} className="overflow-item menu-item" href={href}>
      {children}
    </a>
  )
}

function ActionListGroup({ title, children, selectionVariant }: { title?: ReactNode; children: ReactNode; selectionVariant?: 'single' | 'multiple' }) {
  return (
    <ListContext.Provider value={{ single: selectionVariant === 'single' }}>
      {title && <div className="menu-label">{title}</div>}
      {children}
    </ListContext.Provider>
  )
}

export const ActionList = Object.assign(ActionListRoot, {
  Item: ActionListItem,
  LinkItem: ActionListLinkItem,
  Group: ActionListGroup,
  Divider: () => <div role="separator" className="overflow-sep" data-component="ActionList.Divider" />,
  LeadingVisual,
  TrailingVisual,
  Description,
})

/* ── Data table ───────────────────────────────────────────────── */

export interface Column<T> {
  header: string | (() => ReactNode)
  field?: keyof T | string
  id?: string
  rowHeader?: boolean
  renderCell?: (row: T) => ReactNode
  align?: 'start' | 'end'
  width?: string | number
}

export function DataTable<T extends { id: string | number }>({ columns, data, ...rest }: { columns: Column<T>[]; data: T[]; 'aria-label'?: string; 'aria-labelledby'?: string; cellPadding?: string }) {
  return (
    <div className="table-wrap">
      <table className="ui-table table legacy-table" aria-label={rest['aria-label']} aria-labelledby={rest['aria-labelledby']}>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={c.id ?? String(c.field ?? i)} scope="col" style={{ textAlign: c.align === 'end' ? 'right' : undefined }}>
                {typeof c.header === 'function' ? c.header() : c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.map((row) => (
            <tr key={row.id}>
              {columns.map((c, i) => {
                const value = c.renderCell ? c.renderCell(row) : String((row as Record<string, unknown>)[c.field as string] ?? '')
                const key = c.id ?? String(c.field ?? i)
                const style = { textAlign: c.align === 'end' ? ('right' as const) : undefined }
                return c.rowHeader ? (
                  <th key={key} scope="row" style={{ ...style, fontWeight: 500 }}>
                    {value}
                  </th>
                ) : (
                  <td key={key} style={style}>
                    {value}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export const Table = {
  Container: ({ children, className }: { children: ReactNode; className?: string }) => <div className={['form-stack', className].filter(Boolean).join(' ')} style={{ gap: 'var(--space-4)' }}>{children}</div>,
  Title: ({ children, id, as: Tag = 'h3' }: { children: ReactNode; id?: string; as?: ComponentType<React.HTMLAttributes<HTMLHeadingElement>> | 'h2' | 'h3' }) => (
    <Tag id={id} className="detail-section-title">
      {children}
    </Tag>
  ),
  Subtitle: ({ children, id }: { children: ReactNode; id?: string; as?: unknown }) => (
    <p id={id} className="help-line">
      {children}
    </p>
  ),
  Actions: ({ children }: { children: ReactNode }) => <div className="ui-row">{children}</div>,
}
