import { getPasswordStrength, PASSWORD_RULES } from "./passwordRules";

export default function PasswordStrength({ password }) {
  const { score, label } = getPasswordStrength(password);
  return <section className="password-strength" aria-label="Password requirements">
    <div className="strength-heading"><span>Password strength</span><strong className={`strength-label strength-${score}`}>{password ? label : "Not entered"}</strong></div>
    <div className="strength-meter" role="meter" aria-label="Password strength" aria-valuemin="0" aria-valuemax={PASSWORD_RULES.length} aria-valuenow={score}>
      {PASSWORD_RULES.map((rule, index) => <span className={index < score ? `filled strength-${score}` : ""} key={rule.id}/>)}
    </div>
    <ul className="password-rule-list">
      {PASSWORD_RULES.map(rule => {
        const passed = rule.test(password);
        return <li className={passed ? "passed" : ""} key={rule.id}>
          <span className="material-symbols-outlined" aria-hidden="true">{passed ? "check_circle" : "radio_button_unchecked"}</span>
          {rule.label}
        </li>;
      })}
    </ul>
  </section>;
}
