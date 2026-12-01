import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'

import client from '../../api/client'
import { refusalOf } from '../../api/refusal'
import type { SubjectAccessReport } from '../../types'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { DetailSection } from '../../ui/DetailSection'
import { Field } from '../../ui/Field'
import { Icon } from '../../ui/Icon'
import { Textarea, TextInput } from '../../ui/inputs'

/** Everything the deployment holds about one address, as one downloadable document. */
export function SubjectAccessTab() {
  const [email, setEmail] = useState('')
  const [missing, setMissing] = useState(false)

  const request = useMutation({
    mutationFn: (address: string) =>
      client
        .post<SubjectAccessReport>('/portal/subject-access', { email: address })
        .then((r) => r.data),
  })

  return (
    <DetailSection
      title="A person's data"
      description="Everything this server holds about one address, with the context GDPR Article 15 also requires: purposes, categories, recipients, retention, source. Credentials are withheld and the report says which; other people's commits are left out."
    >
      <form
        className="filter-row"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          setMissing(!email.trim())
          if (email.trim()) request.mutate(email.trim())
        }}
      >
        <Field
          label="Email address"
          hint="They may have no account here; the report is keyed on the address."
          error={missing ? 'Enter the address the request is about.' : undefined}
        >
          <TextInput type="email" value={email} placeholder="person@example.com" onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Button type="submit" variant="primary" busy={request.isPending}>
          {request.isPending ? 'Collecting…' : 'Produce report'}
        </Button>
      </form>

      {request.isError && <Banner title="Could not produce the report">{refusalOf(request.error)}</Banner>}

      {request.data && <SubjectAccessDocument report={request.data} email={email.trim()} />}
    </DetailSection>
  )
}

/**
 * The whole report, verbatim. A subject access response is a legal
 * artefact whose shape follows the schema, so it is shown and downloaded
 * in full rather than summarised.
 */
function SubjectAccessDocument({ report, email }: { report: SubjectAccessReport; email: string }) {
  const text = JSON.stringify(report, null, 2)

  const download = () => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `subject-access-${email}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="form-stack" style={{ gap: 'var(--space-4)' }}>
      <div className="ui-row">
        <strong className="small">Report</strong>
        <Button size="sm" icon={<Icon name="download" />} onClick={download}>
          Download
        </Button>
      </div>
      <Textarea readOnly mono rows={24} value={text} aria-label="Subject access report" />
    </div>
  )
}
