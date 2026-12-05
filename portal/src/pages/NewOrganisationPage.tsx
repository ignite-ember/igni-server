/**
 * Server › Organisations › Create organisation, for a super admin: its name,
 * and the email domains whose people join it, one row each. Creating one
 * makes it the organisation the portal works in and opens its own page.
 */

import { useEffect, useRef, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useOrg } from '../auth/useOrg'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { useMe } from '../hooks/useMe'
import type { CreateOrgRequest, OrgChanged } from '../types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Icon } from '../ui/Icon'
import { TextInput } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageShell } from '../ui/PageShell'
import { useToast } from '../ui/useToast'

interface DomainRow {
  key: number
  value: string
  error: string | null
}

const CRUMBS = [{ label: 'Organisations', to: '/organisations' }, { label: 'Create organisation' }]

export function NewOrganisationPage() {
  useDocumentTitle('Create organisation')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const toast = useToast()
  const me = useMe()
  const { switchOrg } = useOrg()
  const nextKey = useRef(1)
  const domainRefs = useRef(new Map<number, HTMLInputElement>())
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [domains, setDomains] = useState<DomainRow[]>([{ key: 0, value: '', error: null }])
  const [fresh, setFresh] = useState<number | null>(null)
  useEffect(() => {
    if (fresh !== null) domainRefs.current.get(fresh)?.focus()
  }, [fresh])
  const back = () => navigate('/organisations')

  const create = useMutation({
    mutationFn: (body: CreateOrgRequest) => client.post<OrgChanged>('/portal/organizations', body).then((r) => r.data),
    onSuccess: (org) => {
      void queryClient.invalidateQueries({ queryKey: ['me'] })
      void queryClient.invalidateQueries({ queryKey: ['deployment-organizations'] })
      switchOrg(org.id)
      toast({ title: `${org.display_name} created`, body: 'The portal works in it now. Next: add its people, under Team.' })
      navigate(`/organisations/${org.id}`)
    },
    onError: (err: unknown) => {
      // A domain another organisation owns is named in the refusal: say it at that domain's row, otherwise at the name.
      const message = refusalOf(err, 'The organisation was not created. Try again.')
      const about = domains.find((d) => d.value.trim() && message.toLowerCase().includes(d.value.trim().toLowerCase()))
      if (about) setDomains((all) => all.map((d) => (d.key === about.key ? { ...d, error: message } : d)))
      else setNameError(message)
    },
  })

  if (me.data && me.data.is_super_admin !== true) {
    return (
      <PageShell title="Create organisation" crumbs={CRUMBS} onEscape={back} serverScope>
        <PageEmpty icon="lock" title="Super admins only" hint="Organisations are created by the people who manage this igni server." />
      </PageShell>
    )
  }

  const change = (key: number, value: string) => setDomains((all) => all.map((d) => (d.key === key ? { ...d, value, error: null } : d)))
  const addRow = () => {
    const key = nextKey.current++
    setDomains((all) => [...all, { key, value: '', error: null }])
    setFresh(key)
  }

  const submit = () => {
    if (create.isPending) return
    const seen: string[] = []
    const checked = domains
      .filter((d, i) => d.value.trim() || i === 0)
      .map((d) => {
        const value = d.value.trim().toLowerCase()
        const error = !value ? 'Add at least one domain, like acme.com' : seen.includes(value) ? 'This domain is already in the list above' : null
        seen.push(value)
        return { ...d, error }
      })
    const missingName = name.trim() ? null : 'Give it a name'
    setDomains(checked)
    setNameError(missingName)
    if (missingName || checked.some((d) => d.error)) return
    create.mutate({ display_name: name.trim(), domains: checked.map((d) => d.value.trim().toLowerCase()) })
  }

  const many = domains.length > 1

  return (
    <PageShell
      title="Create organisation"
      subtitle="People with an address on its domains join it when they sign in. No two organisations share a domain."
      crumbs={CRUMBS}
      onEscape={back}
    >
      <form
        className="form-stack"
        noValidate
        aria-label="Create organisation"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field label="Organisation name" error={nameError}>
          <TextInput
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setNameError(null)
            }}
            placeholder="Acme Corp"
            autoFocus
          />
        </Field>
        <div className="ui-field">
          <span className="ui-label" id="domains-label">
            Email domains
          </span>
          <div className="row-list" role="group" aria-labelledby="domains-label">
            {domains.map((d, i) => {
              const errorId = `domain-${d.key}-error`
              return (
                <div className="row-list-row" key={d.key}>
                  <div className="row-list-cell">
                    <TextInput
                      ref={(el) => {
                        if (el) domainRefs.current.set(d.key, el)
                        else domainRefs.current.delete(d.key)
                      }}
                      aria-label={many ? `Email domain ${i + 1}` : 'Email domain'}
                      placeholder="acme.com"
                      autoComplete="off"
                      spellCheck={false}
                      value={d.value}
                      aria-invalid={d.error ? true : undefined}
                      aria-describedby={d.error ? errorId : undefined}
                      onChange={(e) => change(d.key, e.target.value)}
                    />
                    {d.error && (
                      <p className="ui-error" id={errorId} role="alert">
                        {d.error}
                      </p>
                    )}
                  </div>
                  {many && (
                    <Button
                      variant="icon"
                      label={d.value.trim() ? `Remove ${d.value.trim()}` : `Remove domain ${i + 1}`}
                      icon={<Icon name="close" />}
                      onClick={() => setDomains((all) => all.filter((x) => x.key !== d.key))}
                    />
                  )}
                </div>
              )
            })}
            <div>
              <Button size="sm" icon={<Icon name="plus" />} onClick={addRow}>
                Add another domain
              </Button>
            </div>
          </div>
        </div>
        <div className="form-actions">
          <Link className="button button--secondary" to="/organisations">
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create organisation
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
