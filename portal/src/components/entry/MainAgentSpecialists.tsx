import { SettingRow } from '../../ui/SettingRow'
import { Switch } from '../../ui/Switch'

/**
 * Which of the group's agents the main agent may call: all of them (null),
 * or the ones switched on here.
 */
export function MainAgentSpecialists({
  available,
  value,
  onChange,
  disabled = false,
}: {
  /** The names the group's other agents load under. */
  available: string[]
  value: string[] | null
  onChange: (next: string[] | null) => void
  disabled?: boolean
}) {
  const all = value === null
  return (
    <>
      <SettingRow
        label="Every agent in the group"
        hint="When it is off, the main agent calls only the agents switched on below."
        control={
          <Switch
            label="Every agent in the group"
            checked={all}
            disabled={disabled}
            onChange={(next) => onChange(next ? null : [...available])}
          />
        }
      />
      {!all &&
        available.map((name) => (
          <SettingRow
            key={name}
            label={name}
            control={
              <Switch
                label={`Calls ${name}`}
                checked={value.includes(name)}
                disabled={disabled}
                onChange={(on) => onChange(on ? [...value, name] : value.filter((n) => n !== name))}
              />
            }
          />
        ))}
    </>
  )
}
