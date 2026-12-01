import type { PluginSource } from '../../lib/newEntryForm'
import { Field } from '../../ui/Field'
import { TextInput } from '../../ui/inputs'

interface PluginSourceFieldsProps {
  value: PluginSource
  onChange: (next: PluginSource) => void
  /** Why the URL was refused, or null. */
  urlError: string | null
}

/** Where a plugin is installed from: a git URL, and optionally a ref and a path inside the repo. */
export function PluginSourceFields({ value, onChange, urlError }: PluginSourceFieldsProps) {
  return (
    <>
      <Field
        label="Source URL"
        error={urlError}
        hint="Leave it empty to write the YAML content below as a plugin entry. Set a URL to install the plugin from git instead."
      >
        <TextInput value={value.url} onChange={(e) => onChange({ ...value, url: e.currentTarget.value })} placeholder="https://github.com/owner/repo" />
      </Field>
      <div className="form-row">
        <Field label="Source ref" hint="Optional: a branch, tag or commit.">
          <TextInput value={value.ref} onChange={(e) => onChange({ ...value, ref: e.currentTarget.value })} placeholder="main" />
        </Field>
        <Field label="Source subdir" hint="Optional: a folder inside the repository.">
          <TextInput value={value.subdir} onChange={(e) => onChange({ ...value, subdir: e.currentTarget.value })} placeholder="plugins/my-plugin" />
        </Field>
      </div>
    </>
  )
}
