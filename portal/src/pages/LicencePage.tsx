/**
 * The server's licence: whose it is, where each paid extension stands (as
 * cards with a licence chip and the expiry as meta), and installing a new one.
 *
 * Ignite Ember protects its paid modules with a signed licence file, a
 * contract and traceability, not DRM. igni server does not enforce the
 * licence — each module verifies the same file itself — so this page
 * reports and installs; it decides nothing (docs/licence-file.md).
 *
 * ## Super admins only, and so is the nav entry
 *
 * `GET` and `PUT /portal/licence` are `require_super_admin`. The entry
 * sits in the sidebar's Deployment group with Organisations and Super
 * admins, shown only to a super admin, for the reason the Compliance
 * entry is hidden from a member: a link that 403s is the flaw F103 found.
 *
 * ## Installing
 *
 * Choose the `.json` file Ignite Ember sent, or paste it. Choosing a file
 * puts its contents in the box, so what is about to be sent is on the
 * screen. igni server verifies it against the keys built into this
 * release before writing anything, and the two refusals are shown in
 * words an admin can act on: a `422` says why the file is not a licence
 * this release accepts, and a `409` says the file is good but the licence
 * is a mounted Secret, which is where it has to go instead.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { LicenceChip } from '../components/extensions/LicenceChip'
import { licenceDay, licenceMeta, MODULE_DESCRIPTIONS, MODULE_NAMES } from '../components/extensions/modules'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { LicenceKind, LicenceModuleStatus, LicenceOverview, UserMe } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { CardGrid } from '../ui/CardGrid'
import { DetailSection } from '../ui/DetailSection'
import { DropZone } from '../ui/DropZone'
import { Icon } from '../ui/Icon'
import { Textarea } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'

const KIND_NAMES: Record<LicenceKind, string> = {
  commercial: 'Commercial',
  evaluation: 'Evaluation',
}

/**
 * What to do about each reason a file is refused (`app.services.licence.Reason`).
 * The server's sentence names the reason; this says what to do next.
 */
const WHAT_TO_DO: Record<string, string> = {
  malformed: 'The file is damaged or is not an igni licence. Ask Ignite Ember to send it again.',
  unknown_key:
    'It was signed with a key this release does not know: a licence for another release, or a test licence. Ask Ignite Ember for a licence for this release.',
  invalid_signature:
    'It has been changed since Ignite Ember signed it, even by a character. Install the file exactly as it was sent.',
}

interface Refusal {
  title: string
  message: string
}

/** Why an upload was not installed, in words an admin can act on. */
function refusalOfInstall(error: unknown): Refusal {
  const response = (error as { response?: { status?: number; data?: { detail?: unknown } } } | null)?.response
  const detail = response?.data?.detail
  if (response?.status === 422 && Array.isArray(detail)) {
    // FastAPI's own 422: the body is not shaped like a licence file at all.
    return {
      title: 'This is not a licence file',
      message:
        'A licence file has four fields: igni_licence, key_id, payload and signature. Check you chose the file Ignite Ember sent.',
    }
  }
  // igni server's own refusals: `{reason, message}`, the message written for a person.
  const { reason, message } = (typeof detail === 'object' && detail !== null ? detail : {}) as {
    reason?: unknown
    message?: unknown
  }
  if (typeof message !== 'string') return { title: 'Not installed', message: refusalOf(error) }
  if (response?.status === 409) return { title: 'The licence is valid, but was not installed', message }
  const next = typeof reason === 'string' ? WHAT_TO_DO[reason] : undefined
  return { title: 'Not installed', message: next ? `${message} ${next}` : message }
}

function Licensee({ overview }: { overview: LicenceOverview }) {
  if (!overview.installed) {
    return (
      <p className="help-line">
        No licence is installed. The free base needs none; each paid extension needs one. Install the file Ignite Ember sent
        below.
      </p>
    )
  }
  if (overview.licence_id === null) {
    // A file is there, and it does not verify: the extensions treat it as no licence at all.
    const first = overview.modules.find((status) => status.message)
    return (
      <Banner title="The installed file is not a valid licence">
        {`${first?.message ?? 'It could not be verified.'} Install the file exactly as Ignite Ember sent it.`}
      </Banner>
    )
  }
  return (
    <dl className="facts" aria-label="Installed licence">
      <dt>Licensed to</dt>
      <dd>{overview.customer}</dd>
      <dt>Licence ID</dt>
      <dd className="mono">{overview.licence_id}</dd>
      {overview.kind && (
        <>
          <dt>Kind</dt>
          <dd>{KIND_NAMES[overview.kind]}</dd>
        </>
      )}
      {overview.issued && (
        <>
          <dt>Issued</dt>
          <dd>{licenceDay(overview.issued)}</dd>
        </>
      )}
      <dt>File</dt>
      <dd className="mono">{overview.path}</dd>
    </dl>
  )
}

function ModuleCard({ status }: { status: LicenceModuleStatus }) {
  return (
    <Card
      variant="catalog"
      name={MODULE_NAMES[status.module]}
      tile={<Icon name="puzzle" />}
      description={MODULE_DESCRIPTIONS[status.module] ?? undefined}
      problem={status.state === 'grace' || status.state === 'read_only' ? status.message : undefined}
      chips={<LicenceChip status={status} />}
      meta={licenceMeta(status)}
    />
  )
}

/**
 * Installing: drop or choose the file Ignite Ember sent and it installs at
 * once; or paste its contents. igni server verifies it against the keys
 * built into this release before writing anything.
 */
function Install() {
  const queryClient = useQueryClient()
  const [text, setText] = useState('')
  const [problem, setProblem] = useState<Refusal | null>(null)
  const [installed, setInstalled] = useState<LicenceOverview | null>(null)

  const install = useMutation({
    mutationFn: (envelope: unknown) => client.put<LicenceOverview>('/portal/licence', envelope).then((r) => r.data),
    onSuccess: (overview) => {
      queryClient.setQueryData(['licence'], overview)
      // The banner and the licensee line everybody sees.
      void queryClient.invalidateQueries({ queryKey: ['licence-notice'] })
      setText('')
      setInstalled(overview)
    },
    onError: (error) => setProblem(refusalOfInstall(error)),
  })

  const send = (raw: string) => {
    setProblem(null)
    setInstalled(null)
    let envelope: unknown
    try {
      envelope = JSON.parse(raw)
    } catch {
      setProblem({
        title: 'Not installed',
        message: 'That is not JSON. Choose the .json file, or paste all of it, from the first { to the last }.',
      })
      return
    }
    install.mutate(envelope)
  }

  return (
    <DetailSection
      title="Install a licence"
      description="To renew, install the new file. It is checked before anything is written, and extensions pick it up within a minute; nothing restarts."
    >
      <div className="form-stack">
        {problem && <Banner title={problem.title}>{problem.message}</Banner>}
        {installed && (
          <p className="help-line" role="status">
            Licence {installed.licence_id} for {installed.customer} is installed.
          </p>
        )}
        <DropZone
          accept=".json,application/json"
          label="Drop the licence file here, or choose it"
          onFile={(file) => {
            const reader = new FileReader()
            reader.onload = () => send(String(reader.result))
            reader.onerror = () => setProblem({ title: 'Not read', message: 'Could not read that file.' })
            reader.readAsText(file)
          }}
        />
        <details className="disclosure">
          <summary>Paste the contents instead</summary>
          <form
            className="form-stack"
            aria-label="Install a pasted licence"
            onSubmit={(e) => {
              e.preventDefault()
              send(text)
            }}
          >
            <Textarea
              mono
              aria-label="Licence contents"
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={6}
            />
            <div>
              <Button type="submit" variant="primary" busy={install.isPending}>
                Install licence
              </Button>
            </div>
          </form>
        </details>
      </div>
    </DetailSection>
  )
}

export function LicencePage() {
  useDocumentTitle('Licence')
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => client.get<UserMe>('/portal/me').then((r) => r.data),
    staleTime: 5 * 60 * 1000,
  })
  const overview = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
    enabled: me.data?.is_super_admin === true,
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Licence" serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="This page is for the people who run this igni server." />
      </PageShell>
    )
  }

  return (
    <PageShell
      title="Licence"
      serverScope
      subtitle="Your licence turns on paid extensions. igni is made by Ignite Ember; they send you the licence file."
    >
      {overview.isError && <Banner title="Could not load the licence">{refusalOf(overview.error)}</Banner>}
      {overview.data && (
        <>
          <DetailSection title="Your licence">
            <Licensee overview={overview.data} />
          </DetailSection>
          <CardGrid label="Paid extensions">
            {overview.data.modules.map((status) => (
              <ModuleCard key={status.module} status={status} />
            ))}
          </CardGrid>
          <p className="help-line">
            Whether each one has connected is on <Link className="text-link" to="/services">Extensions</Link>.
          </p>
        </>
      )}
      <Install />
    </PageShell>
  )
}
