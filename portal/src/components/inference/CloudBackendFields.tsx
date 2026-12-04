import type { AuthMethodInfo } from '../../types'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'
import { AuthFields } from './AuthFields'
import type { FieldErrors } from './fieldErrors'
import { KINDS } from './kinds'
import type { NodeDraft } from './nodeDraft'

/**
 * Where a cloud model service is (`server`) and how igni server signs in to
 * it (`access`). Its models are not typed here: the add page lists or tests
 * them, and a saved connection's Models tab adds them one at a time. The add
 * page and the connection page both use it; on the page a secret already
 * stored can be left blank.
 */
export function CloudBackendFields({
  draft,
  methods,
  onChange,
  secretStored = false,
  part = 'all',
  errors = {},
}: {
  draft: NodeDraft
  methods: AuthMethodInfo[]
  onChange: (change: Partial<NodeDraft>) => void
  secretStored?: boolean
  /** The connection page splits where it is (`server`) from how it signs in (`access`). */
  part?: 'all' | 'server' | 'access'
  /** What is wrong with each field, shown under it. */
  errors?: FieldErrors
}) {
  const auth = (
    <AuthFields methods={methods} value={draft.auth} onChange={(next) => onChange({ auth: next })} secretStored={secretStored} errors={errors} />
  )
  if (part === 'access') return auth
  return (
    <>
      <AddressFields draft={draft} onChange={onChange} errors={errors} />
      {part === 'all' && auth}
    </>
  )
}

/** A project and region, or an endpoint — whichever the provider is addressed by. */
export function AddressFields({
  draft,
  onChange,
  errors = {},
}: {
  draft: NodeDraft
  onChange: (change: Partial<NodeDraft>) => void
  errors?: FieldErrors
}) {
  const kind = KINDS[draft.kind]
  const region = (
    <Field label="Region" hint={kind.address === 'project-region' ? 'Or global.' : undefined} error={errors.region}>
      <TextInput value={draft.region} placeholder={kind.regionPlaceholder} onChange={(e) => onChange({ region: e.target.value })} />
    </Field>
  )
  switch (kind.address) {
    case 'project-region':
      return (
        <div className="form-row">
          <Field label="Project" error={errors.project}>
            <TextInput value={draft.project} placeholder="my-project" onChange={(e) => onChange({ project: e.target.value })} />
          </Field>
          {region}
        </div>
      )
    case 'region':
      return region
    case 'url':
    case 'url-optional':
      return (
        <Field label="Endpoint" hint={kind.endpointCaption} error={errors.address}>
          <TextInput value={draft.baseUrl} placeholder={kind.endpointPlaceholder} onChange={(e) => onChange({ baseUrl: e.target.value })} />
        </Field>
      )
  }
}
