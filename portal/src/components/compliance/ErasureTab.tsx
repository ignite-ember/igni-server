import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { ErasureResult } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Callout } from '../../ui/Callout'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'
import { countOf } from '../../utils/plural'

/**
 * Redacts one address from stored provider payloads.
 *
 * It edits rows in place and cannot be undone, so the address must be
 * typed twice before the button enables.
 */
export function ErasureTab() {
  const [email, setEmail] = useState('')
  const [confirmation, setConfirmation] = useState('')

  const erase = useMutation({
    mutationFn: (address: string) =>
      client
        .post<ErasureResult>('/portal/erasure', { email: address })
        .then((r) => r.data),
  })

  const matches = email.trim() !== '' && email.trim() === confirmation.trim()

  return (
    <DetailSection
      title="Remove a person from stored records"
      description="Redacts one person from the raw provider payloads igni keeps: their address, their name where it sits beside it, and their known provider logins. Everyone else in the same events is left intact. GDPR Article 17."
    >
      <Callout tone="attention">This rewrites stored data and cannot be undone.</Callout>
      <form
        className="form-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (matches) erase.mutate(email.trim())
        }}
      >
        <Field label="Email address to redact">
          <TextInput type="email" value={email} placeholder="person@example.com" onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Type it again to confirm" hint="A wrong address here redacts nobody and reports success, so it is worth the second look.">
          <TextInput type="email" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} />
        </Field>
        <div className="ui-row">
          <Button type="submit" variant="danger-solid" busy={erase.isPending} disabled={!matches}>
            {erase.isPending ? 'Redacting…' : 'Redact from stored payloads'}
          </Button>
          {email.trim() && !matches && <span className="small faint">The two addresses do not match yet.</span>}
        </div>
      </form>

      {erase.isError && <Banner title="The redaction did not run">{refusalOf(erase.error)}</Banner>}

      {erase.data && <ErasureOutcome result={erase.data} />}
    </DetailSection>
  )
}

/** "Redacted nothing" and "redacted some" look different: the first is often a misspelling. */
function ErasureOutcome({ result }: { result: ErasureResult }) {
  if (result.events_redacted === 0) {
    return (
      <Callout>
        <strong>Nothing to redact</strong>. No stored payload mentions that address. Check the spelling: this is also
        what a correct request looks like when the payloads have already been pruned by retention.
      </Callout>
    )
  }
  return (
    <Callout>
      <strong>Redacted from {countOf(result.events_redacted, 'stored event')}.</strong> Matched on the address and{' '}
      {countOf(result.logins_included, 'known provider login')}.
    </Callout>
  )
}
