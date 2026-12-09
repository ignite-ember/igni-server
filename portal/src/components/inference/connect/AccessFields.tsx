import type { AuthMethodInfo } from '../../../types'
import { Field } from '../../../ui/Field'
import { PasswordInput, TextInput } from '../../../ui/inputs'
import { CloudBackendFields } from '../CloudBackendFields'
import type { FieldErrors } from '../fieldErrors'
import { isCloud, KINDS } from '../kinds'
import type { NodeDraft } from '../nodeDraft'
import type { Provider } from './providers'

/**
 * Where the connection is and how igni signs in to it: an own server's
 * address and optional key, OpenAI's key, or a cloud's address and sign-in
 * method — each problem under the field it is about.
 */
export function AccessFields({
  provider,
  draft,
  methods,
  errors,
  onChange,
}: {
  provider: Provider
  draft: NodeDraft
  methods: AuthMethodInfo[]
  errors: FieldErrors
  onChange: (change: Partial<NodeDraft>) => void
}) {
  if (isCloud(draft.kind)) return <CloudBackendFields draft={draft} methods={methods} onChange={onChange} errors={errors} />
  return (
    <>
      {!provider.baseUrl && (
        <Field label="Address" hint={KINDS.openai.endpointCaption} error={errors.address}>
          <TextInput
            value={draft.baseUrl}
            placeholder={KINDS.openai.endpointPlaceholder}
            onChange={(e) => onChange({ baseUrl: e.target.value })}
            autoFocus
          />
        </Field>
      )}
      <Field
        label={provider.keyRequired ? 'API key' : 'API key (optional)'}
        hint={
          provider.keyRequired
            ? 'An OpenAI project key. Stored encrypted and never shown again.'
            : 'Only if the server checks one, as vLLM started with --api-key does. Stored encrypted.'
        }
        error={errors.secret}
      >
        <PasswordInput value={draft.apiKey} onChange={(e) => onChange({ apiKey: e.target.value })} autoFocus={Boolean(provider.baseUrl)} />
      </Field>
    </>
  )
}
