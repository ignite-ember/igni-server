import { useEffect, useState } from 'react'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'

const COPIED_FOR_MS = 2000

/** A temporary password the server just issued, and whom it is for. */
export interface IssuedPassword {
  email: string
  password: string
  /** What happened: a new account, or a member's password reset. */
  reason: 'created' | 'reset'
}

/**
 * The temporary password, shown once.
 *
 * The server returns it in one response and keeps only its hash, so this
 * panel is the only place the admin will ever see it. It stays until
 * dismissed rather than fading, because the admin has to copy it and pass
 * it on.
 */
export function TemporaryPasswordNotice({ issued, onDismiss }: { issued: IssuedPassword; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_FOR_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    await navigator.clipboard.writeText(issued.password)
    setCopied(true)
  }

  const title = issued.reason === 'created' ? `Account created for ${issued.email}` : `Password reset for ${issued.email}`
  const what =
    issued.reason === 'created'
      ? 'Give them this temporary password.'
      : 'They have been signed out everywhere. Give them this temporary password.'

  return (
    <Banner tone="live" title={title} onDismiss={onDismiss}>
      <div className="form-stack">
        <p className="help-line">
          {what} They choose their own the first time they sign in, in the portal or the desktop app.
        </p>
        <div className="copy-row">
          <TextInput value={issued.password} readOnly mono className="invite-url-field" aria-label="Temporary password" />
          <Button icon={<Icon name={copied ? 'check' : 'copy'} />} onClick={copy}>
            {copied ? 'Copied' : 'Copy password'}
          </Button>
        </div>
        <p className="help-line">
          <strong>You will not see this password again. igni keeps only a hash of it.</strong>
        </p>
      </div>
    </Banner>
  )
}
