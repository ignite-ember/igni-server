/** A filled section: a quiet uppercase head, its body, and an optional footer. */

import { useId, type ReactNode } from 'react'

interface DetailSectionProps {
  title?: ReactNode
  description?: ReactNode
  count?: number
  actions?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  className?: string
  /** Heading level for the title; pages keep their one h1. */
  as?: 'h2' | 'h3'
}

export function DetailSection({ title, description, count, actions, footer, children, className, as: H = 'h2' }: DetailSectionProps) {
  const id = useId()
  return (
    <section className={['detail-section', className].filter(Boolean).join(' ')} aria-labelledby={title ? id : undefined}>
      {(title || actions) && (
        <div className="detail-section-head">
          {title && (
            <H className="detail-section-title" id={id}>
              {title}
            </H>
          )}
          {count !== undefined && <span className="count-pill">{count}</span>}
          {actions}
        </div>
      )}
      {description && <p className="detail-section-desc">{description}</p>}
      {children}
      {footer && <div className="detail-section-foot">{footer}</div>}
    </section>
  )
}
