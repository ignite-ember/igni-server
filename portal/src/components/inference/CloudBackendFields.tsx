import type { AuthMethodInfo } from '../../types'
import { Field } from '../../ui/Field'
import { Textarea, TextInput } from '../../ui/inputs'
import { AuthFields } from './AuthFields'
import { KINDS } from './kinds'
import type { NodeDraft } from './nodeDraft'

/**
 * Where a cloud model service is, what it serves, and how igni server signs
 * in to it. Nothing to check first: a cloud's models are typed, by the name
 * callers use, and mapped to the provider's own name where they differ.
 * The add dialog and the connection page both use it; on the page a secret
 * already stored can be left blank.
 */
export function CloudBackendFields({
  draft,
  methods,
  onChange,
  secretStored = false,
  part = 'all',
}: {
  draft: NodeDraft
  methods: AuthMethodInfo[]
  onChange: (change: Partial<NodeDraft>) => void
  secretStored?: boolean
  /** The connection page splits where it is and what it serves (`server`) from how it signs in (`access`). */
  part?: 'all' | 'server' | 'access'
}) {
  const kind = KINDS[draft.kind]
  const auth = <AuthFields methods={methods} value={draft.auth} onChange={(next) => onChange({ auth: next })} secretStored={secretStored} />
  if (part === 'access') return auth
  return (
    <>
      <AddressFields draft={draft} onChange={onChange} />

      <Field label="Models" hint="Comma-separated: the names igni's users will ask for.">
        <TextInput value={draft.modelsText} placeholder={kind.modelPlaceholder} onChange={(e) => onChange({ modelsText: e.target.value })} />
      </Field>

      <Field
        label="Provider's names"
        hint={
          <>
            One <code>name = provider-name</code> per line, where the provider knows a model by another name: {kind.providerNameHint}.
          </>
        }
      >
        <Textarea
          value={draft.modelIdsText}
          placeholder={kind.providerNameExample}
          onChange={(e) => onChange({ modelIdsText: e.target.value })}
          rows={2}
        />
      </Field>

      {part === 'all' && auth}
    </>
  )
}

/** A project and region, or an endpoint — whichever the provider is addressed by. */
function AddressFields({ draft, onChange }: { draft: NodeDraft; onChange: (change: Partial<NodeDraft>) => void }) {
  const kind = KINDS[draft.kind]
  const region = (
    <Field label="Region" hint={kind.address === 'project-region' ? 'Or global.' : undefined}>
      <TextInput value={draft.region} placeholder={kind.regionPlaceholder} onChange={(e) => onChange({ region: e.target.value })} />
    </Field>
  )
  switch (kind.address) {
    case 'project-region':
      return (
        <div className="form-row">
          <Field label="Project">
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
        <Field label="Endpoint" hint={kind.endpointCaption}>
          <TextInput value={draft.baseUrl} placeholder={kind.endpointPlaceholder} onChange={(e) => onChange({ baseUrl: e.target.value })} />
        </Field>
      )
  }
}
