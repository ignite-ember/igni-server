import { Icon } from '../ui/Icon'
import { PASSWORD_RULES } from './passwordRules'

/** The server's password rules as a live checklist under the field: each one ticks as it is met. */
export function PasswordRuleList({ password, id }: { password: string; id?: string }) {
  return (
    <ul className="rule-list" id={id} aria-label="Password rules">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(password)
        return (
          <li key={rule.label} data-met={met}>
            <Icon name={met ? 'check' : 'dot'} size={10} /> {rule.label}
            <span className="ui-visually-hidden">{met ? ' (met)' : ' (not yet)'}</span>
          </li>
        )
      })}
    </ul>
  )
}
