/** One line of code with a copy button that says "Copied". */

import { useSavedFlash } from './useSavedFlash'
import { Button } from './Button'
import { Icon } from './Icon'

export function CodeBlock({ code, label = 'Copy' }: { code: string; label?: string }) {
  const [copied, flash] = useSavedFlash()
  return (
    <div className="code-block">
      <code>{code}</code>
      <span className="code-block-copied" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
      <Button
        variant="icon"
        size="sm"
        label={label}
        icon={<Icon name="copy" />}
        onClick={() => {
          void navigator.clipboard?.writeText(code).then(flash, () => undefined)
        }}
      />
    </div>
  )
}
