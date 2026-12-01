import { useEffect, useState } from 'react'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Icon } from '../../ui/Icon'
import { TextInput } from '../../ui/inputs'

import type { InvitedMember } from '../../types'

const COPIED_FOR_MS = 2000

/**
 * The link to pass on when we could not send it.
 *
 * Shown as a panel rather than a toast because the admin has to *act* on
 * it — copy it, paste it into Slack — and a message that dismisses
 * itself after three seconds is the wrong shape for that. It stays until
 * the next invite replaces it.
 */
export function UnsentInvite({ invite, onDismiss }: { invite: InvitedMember; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), COPIED_FOR_MS)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = async () => {
    await navigator.clipboard.writeText(invite.invite_url)
    setCopied(true)
  }

  return (
    <Banner tone="live" title="No email was sent" onDismiss={onDismiss}>
      <div className="form-stack">
        <p className="help-line">
          This server has no email relay set up, so {invite.email} has not been notified. Send them this link: it is
          how they claim the invite, and it is safe to share.
        </p>
        <div className="copy-row">
          <TextInput value={invite.invite_url} readOnly mono className="invite-url-field" aria-label="Invite link" />
          <Button icon={<Icon name={copied ? 'check' : 'copy'} />} onClick={copy}>
            {copied ? 'Copied' : 'Copy link'}
          </Button>
        </div>
      </div>
    </Banner>
  )
}
