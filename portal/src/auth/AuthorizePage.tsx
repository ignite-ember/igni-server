/**
 * Signing a person in to a registered client — the `authorization_endpoint`
 * in igni's metadata (docs/service-identity.md §5).
 *
 * Flow:
 * 1. A service sends the browser here with
 *    `?response_type=code&client_id&redirect_uri&state&code_challenge&code_challenge_method=S256`.
 * 2. Not signed in: `AuthRoute` sends the person to /login with this
 *    URL, query and all, as `returnTo`, and sign-in brings them back.
 * 3. `GET /portal/oauth/request` says which application is asking and
 *    which organisations the person can sign in to it as. The server
 *    refuses an application that is not approved, or a redirect address
 *    it did not register.
 * 4. The person picks an organisation (chosen for them if they have
 *    one) and continues; `POST /portal/oauth/authorize` answers with
 *    where to send the browser, carrying a one-time code.
 *
 * **Nothing here redirects on an error.** A refused request is shown on
 * this page and goes no further: sending the browser to a redirect
 * address the server has just refused is exactly what an attacker
 * building the link would want.
 */

import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { AuthorizationAsk } from '../types'
import { AuthShell } from '../ui/AuthShell'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { RadioCards } from '../ui/RadioCards'

interface AuthorizationRequest {
  client_id: string
  redirect_uri: string
  state: string
  code_challenge: string
  code_challenge_method: 'S256'
}

/** The request in the query string, or why it cannot be used. */
function readRequest(params: URLSearchParams): { request: AuthorizationRequest } | { problem: string } {
  const clientId = params.get('client_id')
  const redirectUri = params.get('redirect_uri')
  if (!clientId || !redirectUri) {
    return { problem: 'This sign-in link does not say which application is asking, or where to return to.' }
  }
  if (params.get('response_type') !== 'code') {
    return { problem: 'This sign-in link asks for something igni does not offer. Only response_type=code is supported.' }
  }
  const challenge = params.get('code_challenge')
  if (params.get('code_challenge_method') !== 'S256' || !challenge) {
    return { problem: 'This sign-in link has no S256 code challenge, so igni will not use it.' }
  }
  return {
    request: {
      client_id: clientId,
      redirect_uri: redirectUri,
      state: params.get('state') ?? '',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    },
  }
}

function Refused({ reason }: { reason: string }) {
  return (
    <AuthShell
      title="This sign-in cannot continue"
      subtitle="Go back to the application and try again. If it keeps happening, tell whoever runs it."
      footer={<Link to="/dashboard">Go to the dashboard</Link>}
    >
      <Banner title={reason} />
    </AuthShell>
  )
}

export function AuthorizePage() {
  useDocumentTitle('Sign in')
  const [params] = useSearchParams()
  const read = readRequest(params)
  const request = 'request' in read ? read.request : null
  const [chosen, setChosen] = useState<string | null>(null)
  const [mismatch, setMismatch] = useState(false)
  const [unchosen, setUnchosen] = useState(false)

  const ask = useQuery({
    queryKey: ['oauth-request', request?.client_id, request?.redirect_uri],
    queryFn: () =>
      client
        .get<AuthorizationAsk>('/portal/oauth/request', {
          params: { client_id: request!.client_id, redirect_uri: request!.redirect_uri },
        })
        .then((r) => r.data),
    enabled: request !== null,
    // A refusal is an answer, not a blip: asking again would only show
    // the spinner for longer before saying the same thing.
    retry: false,
    staleTime: 0,
  })

  const authorize = useMutation({
    mutationFn: (organisation: string) =>
      client
        .post<{ redirect_to: string }>('/portal/oauth/authorize', { ...request!, organisation })
        .then((r) => r.data),
    onSuccess: ({ redirect_to }) => {
      // The server built this from a redirect address the application
      // registered. Checked anyway, because it is the one value on this
      // page that leaves igni.
      if (!request || !redirect_to.startsWith(request.redirect_uri)) {
        setMismatch(true)
        return
      }
      window.location.assign(redirect_to)
    },
  })

  if ('problem' in read) return <Refused reason={read.problem} />
  if (ask.isError) {
    return <Refused reason={refusalOf(ask.error, 'igni could not check this sign-in request. Try again.')} />
  }
  if (mismatch) {
    return <Refused reason="igni was about to send you somewhere the application did not register, and stopped." />
  }
  if (!ask.data) {
    return (
      <AuthShell title="Checking the request…" bare>
        <div className="page-loading" role="status">
          <span className="ui-spinner" aria-hidden="true" />
          Checking the request…
        </div>
      </AuthShell>
    )
  }

  const { client_name: clientName, organisations } = ask.data
  const selected = chosen ?? (organisations.length === 1 ? organisations[0].org_id : null)
  const leaving = authorize.isPending || authorize.isSuccess

  if (organisations.length === 0) {
    return (
      <AuthShell title={`Sign in to ${clientName}`} footer={<Link to="/dashboard">Go to the dashboard</Link>}>
        <p style={{ margin: 0 }}>
          You are not in any organisation on this igni server, so you cannot sign in to {clientName}. Ask an admin to
          add you to one.
        </p>
      </AuthShell>
    )
  }

  return (
    <AuthShell
      title={`Sign in to ${clientName}`}
      subtitle={`${clientName} will receive your name, your email address and your role in the organisation you sign in as.`}
    >
      <form
        className="form-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (leaving) return
          if (!selected) return setUnchosen(true)
          authorize.mutate(selected)
        }}
      >
        {organisations.length === 1 ? (
          <p style={{ margin: 0 }}>
            Signing in as a member of <strong>{organisations[0].name}</strong>.
          </p>
        ) : (
          <>
            <span className="ui-label">Organisation</span>
            <RadioCards
              legend="Organisation"
              value={selected ?? ''}
              onChange={(value) => {
                setChosen(value)
                setUnchosen(false)
              }}
              options={organisations.map((org) => ({ value: org.org_id, title: org.name, label: org.name }))}
            />
            {unchosen && (
              <p className="ui-error" role="alert">
                Choose the organisation to sign in as.
              </p>
            )}
          </>
        )}

        {authorize.isError && <Banner title="Not signed in">{refusalOf(authorize.error)}</Banner>}

        <Button type="submit" variant="primary" block busy={leaving}>
          {leaving ? `Returning you to ${clientName}…` : 'Continue'}
        </Button>
      </form>
    </AuthShell>
  )
}
