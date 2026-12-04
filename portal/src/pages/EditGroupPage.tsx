/**
 * A group's name, description and (hidden for now) branding, as fields that save as they
 * change: a text field on leaving it (or Enter), a colour or an image as
 * soon as it is picked, each with an inline "Saved". Every save sends the
 * whole record, as the API has always been sent it.
 */

import { useState, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useParams } from 'react-router-dom'

import client from '../api/client'
import { refusalOf } from '../api/refusal'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import type { GroupTheme, OrgGroupDetail } from '../types'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { DetailSection } from '../ui/DetailSection'
import { BRANDING_SHOWN } from '../components/group/brandingShown'
import { DropZone } from '../ui/DropZone'
import { Field } from '../ui/Field'
import { TextInput, Textarea } from '../ui/inputs'
import { PageEmpty } from '../ui/PageEmpty'
import { PageLoading, PageShell } from '../ui/PageShell'
import { SavedTick } from '../ui/SavedTick'
import { SettingRow } from '../ui/SettingRow'
import { useSavedFlash } from '../ui/useSavedFlash'

/** Matches the server's cap in `GroupTheme`, so the admin finds out at the picker, not after a save. */
const MAX_BRAND_MARK_BYTES = 64 * 1024

/** What the server's `BRAND_MARK_MIME_PATTERN` accepts. */
const BRAND_MARK_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml']

interface Values {
  name: string
  description: string
  theme: GroupTheme
}

type Key = 'name' | 'description' | 'brand_name' | 'brand_mark' | 'accent' | 'danger' | 'success'

/** One optional colour: a native colour input cannot say "unset", so clearing is its own control. */
function ColourRow({
  label,
  hint,
  value,
  saved,
  onPick,
  onClear,
}: {
  label: string
  hint: string
  value: string | null | undefined
  saved: boolean
  onPick: (next: string) => void
  onClear: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <SettingRow
      label={label}
      hint={hint}
      saved={saved}
      control={
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-4)' }}>
          <span className="small muted">{value ?? "igni's default"}</span>
          <input
            type="color"
            aria-label={label}
            value={draft ?? value ?? '#ee6138'}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={() => {
              if (draft && draft !== value) onPick(draft)
              setDraft(null)
            }}
            style={{ width: 40, height: 28, padding: 0, border: 0, background: 'none' }}
          />
          {value && (
            <Button size="sm" variant="ghost" onClick={onClear} label={`Clear ${label.toLowerCase()}`}>
              Clear
            </Button>
          )}
        </span>
      }
    />
  )
}

export function EditGroupPage() {
  const { id: groupId } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  useDocumentTitle('Edit group')

  const groupQuery = useQuery({
    queryKey: ['group', groupId],
    queryFn: () => client.get<OrgGroupDetail>(`/portal/groups/${groupId}`).then((r) => r.data),
  })
  const group = groupQuery.data

  // Drafts are null until edited, so the fields show what the group says
  // without an effect to seed them, and a cleared field stays clear.
  const [name, setName] = useState<string | null>(null)
  const [description, setDescription] = useState<string | null>(null)
  const [brandName, setBrandName] = useState<string | null>(null)
  // What the server holds after the last save; the drafts above are only what is typed.
  const [saved, setSaved] = useState<Values | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [savedKey, setSavedKey] = useState<Key | null>(null)
  const [shown, flash] = useSavedFlash()

  const current: Values = saved ?? {
    name: group?.name ?? '',
    description: group?.description ?? '',
    theme: group?.theme ?? {},
  }

  const save = useMutation({
    mutationFn: (values: Values) =>
      client
        .patch(`/portal/groups/${groupId}`, {
          name: values.name.trim(),
          description: values.description.trim() || null,
          // Always sent, because the page always shows the current theme. A
          // theme with every field cleared tells the server to drop branding.
          theme: Object.fromEntries(Object.entries(values.theme).filter(([, v]) => v)) as GroupTheme,
        })
        .then((r) => r.data),
    onSuccess: (_data, values) => {
      setSaved(values)
      queryClient.invalidateQueries({ queryKey: ['group', groupId] })
      queryClient.invalidateQueries({ queryKey: ['groups'] })
      flash()
    },
    onError: (err: unknown) => setError(refusalOf(err, 'Could not save the group')),
  })

  /** Saves one changed value with the rest as they are; nothing is sent when nothing changed. */
  const commit = (key: Key, values: Values) => {
    if (!values.name.trim()) {
      setError('A group needs a name')
      return
    }
    const same =
      values.name.trim() === current.name.trim() &&
      (values.description.trim() || null) === (current.description.trim() || null) &&
      JSON.stringify(values.theme) === JSON.stringify(current.theme)
    if (same) return
    setError(null)
    setSavedKey(key)
    save.mutate(values)
  }
  const setTheme = (key: keyof GroupTheme & Key, next: string | null) => commit(key, { ...current, theme: { ...current.theme, [key]: next } })
  const tick = (key: Key) => shown && savedKey === key

  if (groupQuery.isLoading) {
    return (
      <PageShell title="Edit group" crumbs={[{ label: 'Groups', to: '/groups' }]}>
        <PageLoading />
      </PageShell>
    )
  }

  if (groupQuery.isError || !group) {
    return (
      <PageShell title="Group not found" crumbs={[{ label: 'Groups', to: '/groups' }]}>
        <Banner title="This group may have been deleted." />
        <div>
          <Link className="button button--secondary button--md" to="/groups">
            Back to groups
          </Link>
        </div>
      </PageShell>
    )
  }

  const crumbs = [{ label: 'Groups', to: '/groups' }, { label: group.name, to: `/groups/${groupId}` }, { label: 'Edit' }]

  // The group holding what igni ships takes no edits: the server refuses them.
  if (group.is_default) {
    return (
      <PageShell title={`Edit ${group.name}`} crumbs={crumbs} narrow>
        <PageEmpty
          icon="lock"
          title="This is what igni ships"
          hint="Its name and description are fixed. Copy it to make a group of your own."
          action={
            <span style={{ display: 'inline-flex', gap: 'var(--space-4)' }}>
              <Link className="button button--secondary button--md" to={`/groups/${groupId}`}>
                Back to the group
              </Link>
              <Link className="button button--secondary button--md" to="/groups/new">
                New group from it
              </Link>
            </span>
          }
        />
      </PageShell>
    )
  }

  const nameValue = name ?? current.name
  const descriptionValue = description ?? current.description
  const brandNameValue = brandName ?? current.theme.brand_name ?? ''
  const label = (text: ReactNode, key: Key) => (
    <span style={{ display: 'inline-flex', gap: 'var(--space-4)', alignItems: 'center' }}>
      {text}
      <SavedTick shown={tick(key)} />
    </span>
  )

  return (
    <PageShell
      title={`Edit ${group.name}`}
      subtitle="Changes save as you make them."
      crumbs={crumbs}
      onEscape={() => navigate(`/groups/${groupId}`)}
      narrow
    >
      {error && <Banner title={error} onDismiss={() => setError(null)} />}

      <DetailSection title="Name and description">
        <Field label={label('Name', 'name')} hint="What members see, and what a copy of this group starts from.">
          <TextInput
            value={nameValue}
            onChange={(e) => {
              setName(e.currentTarget.value)
              setError(null)
            }}
            onBlur={() => commit('name', { ...current, name: nameValue })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit('name', { ...current, name: nameValue })
            }}
            autoFocus
          />
        </Field>
        <Field
          label={label('Description', 'description')}
          hint="What this group is for, who belongs in it, and why it holds what it holds. Members do not see it; it is here so the next admin does not have to guess."
        >
          <Textarea
            value={descriptionValue}
            onChange={(e) => setDescription(e.currentTarget.value)}
            onBlur={() => commit('description', { ...current, description: descriptionValue })}
            rows={8}
          />
        </Field>
      </DetailSection>

      {BRANDING_SHOWN && (
        <DetailSection
          title="Branding"
          description="What this group's people see in the igni app. Anything left unset stays igni's; light and dark still follow each person's own choice."
        >
          <SettingRow
            label="Brand name"
            hint="Replaces the igni wordmark in the app's header. Leave it empty to keep igni."
            saved={tick('brand_name')}
            control={
              <TextInput
                aria-label="Brand name"
                value={brandNameValue}
                placeholder="igni"
                style={{ width: 180 }}
                onChange={(e) => setBrandName(e.currentTarget.value)}
                onBlur={() => setTheme('brand_name', brandNameValue.trim() || null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') setTheme('brand_name', brandNameValue.trim() || null)
                }}
              />
            }
          />
          <SettingRow
            label="Brand mark"
            hint="PNG, JPEG, WebP or SVG, up to 64 KB. Stored with the group and sent inline, so it works offline."
            saved={tick('brand_mark')}
            control={
              current.theme.brand_mark ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-4)' }}>
                  <img src={current.theme.brand_mark} alt="Brand mark preview" style={{ width: 32, height: 32, objectFit: 'contain' }} />
                  <Button size="sm" variant="ghost" onClick={() => setTheme('brand_mark', null)}>
                    Remove
                  </Button>
                </span>
              ) : null
            }
          />
          <DropZone
            accept={BRAND_MARK_TYPES.join(',')}
            label={current.theme.brand_mark ? 'Drop a new mark here, or choose a file' : 'Drop the mark here, or choose a file'}
            onFile={(file) => {
              if (!BRAND_MARK_TYPES.includes(file.type)) return setError('A brand mark must be a PNG, JPEG, WebP or SVG.')
              // Base64 inflates by about a third, and the server measures the encoded string.
              if (file.size * 1.37 > MAX_BRAND_MARK_BYTES) return setError('That image is over the 64 KB limit once encoded.')
              const reader = new FileReader()
              reader.onload = () => setTheme('brand_mark', String(reader.result))
              reader.onerror = () => setError('Could not read that file.')
              reader.readAsDataURL(file)
            }}
          />
          <ColourRow
            label="Accent"
            hint="The main brand colour: buttons, links, the header. Hover states follow from it."
            value={current.theme.accent}
            saved={tick('accent')}
            onPick={(v) => setTheme('accent', v)}
            onClear={() => setTheme('accent', null)}
          />
          <ColourRow
            label="Danger"
            hint="Errors and destructive actions. Most groups leave this alone."
            value={current.theme.danger}
            saved={tick('danger')}
            onPick={(v) => setTheme('danger', v)}
            onClear={() => setTheme('danger', null)}
          />
          <ColourRow
            label="Success"
            hint="Finished runs and confirmations."
            value={current.theme.success}
            saved={tick('success')}
            onPick={(v) => setTheme('success', v)}
            onClear={() => setTheme('success', null)}
          />
        </DetailSection>
      )}

      <div>
        <Link className="button button--secondary button--md" to={`/groups/${groupId}`}>
          Back to the group
        </Link>
      </div>
    </PageShell>
  )
}
