/**
 * Your account › API keys › Create key: what the key is for and how long it
 * lasts. The key itself is in the one response that makes it, so it is
 * handed to the API keys tab and shown there once.
 */

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { NEW_API_KEY } from '../components/account/newApiKey'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { handOff } from '../lib/handoff'
import type { ApiKeyLifetime, CreatedApiKey } from '../types'
import { Button } from '../ui/Button'
import { Field } from '../ui/Field'
import { Select, TextInput } from '../ui/inputs'
import { PageShell } from '../ui/PageShell'

const LIFETIMES: ApiKeyLifetime[] = [30, 90, 365]
const KEYS_TAB = '/settings?tab=keys'
const CRUMBS = [{ label: 'Your account', to: '/settings' }, { label: 'API keys', to: KEYS_TAB }, { label: 'Create key' }]

export function NewApiKeyPage() {
  useDocumentTitle('Create key')
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [days, setDays] = useState<ApiKeyLifetime>(90)
  const [nameError, setNameError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: (body: { name: string; expires_in_days: ApiKeyLifetime }) =>
      client.post<CreatedApiKey>('/portal/api-keys', body).then((r) => r.data),
    onSuccess: (key) => {
      void queryClient.invalidateQueries({ queryKey: ['api-keys'] })
      handOff(NEW_API_KEY, key)
      navigate(KEYS_TAB)
    },
    onError: (err: unknown) => setNameError(refusalOf(err, 'The key was not created. Try again.')),
  })

  return (
    <PageShell
      title="Create key"
      subtitle="You see the key once, right after it is created. It acts as you, with your access, until it expires or you revoke it."
      crumbs={CRUMBS}
      onEscape={() => navigate(KEYS_TAB)}
    >
      <form
        className="form-stack"
        noValidate
        aria-label="Create key"
        onSubmit={(e) => {
          e.preventDefault()
          if (create.isPending) return
          if (!name.trim()) return setNameError('Say which program it is for, so you can tell keys apart.')
          create.mutate({ name: name.trim(), expires_in_days: days })
        }}
      >
        <Field label="What it is for" hint="What will use it? e.g. CI runner" error={nameError}>
          <TextInput
            value={name}
            maxLength={100}
            placeholder="Nightly review job"
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              setNameError(null)
            }}
          />
        </Field>
        <Field label="Expires after">
          <Select value={days} onChange={(e) => setDays(Number(e.target.value) as ApiKeyLifetime)}>
            {LIFETIMES.map((lifetime) => (
              <option key={lifetime} value={lifetime}>
                {lifetime} days
              </option>
            ))}
          </Select>
        </Field>
        <div className="form-actions">
          <Link className="button button--secondary" to={KEYS_TAB}>
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={create.isPending}>
            Create key
          </Button>
        </div>
      </form>
    </PageShell>
  )
}
