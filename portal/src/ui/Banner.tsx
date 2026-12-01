/** Errors (red), and the orange "live / needs you" strip. Dismissible when given `onDismiss`. */

import type { ReactNode } from 'react'

import { Button } from './Button'
import { Icon } from './Icon'

interface BannerProps {
  tone?: 'error' | 'live'
  title?: ReactNode
  children?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
}

export function Banner({ tone = 'error', title, children, action, onDismiss }: BannerProps) {
  return (
    <div className={tone === 'error' ? 'ui-banner banner' : 'ui-banner banner banner--live'} data-tone={tone === 'error' ? 'danger' : 'warning'} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon name={tone === 'error' ? 'alert' : 'info'} />
      <div className="ui-banner-body">
        {title && <strong className="banner-title">{title}</strong>}
        {children}
      </div>
      {action}
      {onDismiss && <Button variant="icon" size="sm" label="Dismiss" icon={<Icon name="close" />} onClick={onDismiss} />}
    </div>
  )
}
