/**
 * The Licence tab of Extensions: whose licence this is, and installing a
 * new one. Where each paid extension stands is the licence chip on its
 * card under Installed or Available.
 *
 * Ignite Ember protects its paid modules with a signed licence file, a
 * contract and traceability, not DRM. igni server does not enforce the
 * licence — each module verifies the same file itself — so this tab
 * reports and installs; it decides nothing (docs/licence-file.md).
 *
 * `GET` and `PUT /portal/licence` are `require_super_admin`, as is the
 * Extensions page around it.
 *
 * Installing: choose the `.json` file Ignite Ember sent, or paste it. igni
 * server verifies it against the keys built into this release before
 * writing anything, and the two refusals are shown in words an admin can
 * act on: a `422` says why the file is not a licence this release accepts,
 * and a `409` says the file is good but the licence is a mounted Secret,
 * which is where it has to go instead.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { licenceDay } from '../components/extensions/modules'
import type { LicenceKind, LicenceOverview } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { DetailSection } from '../ui/DetailSection'
import { DropZone } from '../ui/DropZone'
import { Textarea } from '../ui/inputs'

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

/** The Licence tab of Extensions: whose licence this is, and installing a new one. Each extension's licence state is on its card. */
export function LicenceTab() {
  const overview = useQuery({
    queryKey: ['licence'],
    queryFn: () => client.get<LicenceOverview>('/portal/licence').then((r) => r.data),
  })

  return (
    <>
      {overview.isError && <Banner title="Could not load the licence">{refusalOf(overview.error)}</Banner>}
      {overview.data && (
        <DetailSection title="Your licence">
          <Licensee overview={overview.data} />
        </DetailSection>
      )}
      <Install />
    </>
  )
}
