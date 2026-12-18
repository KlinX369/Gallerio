export const PASSWORD_RULES = [
  { id: "length", label: "At least 12 characters", test: value => value.length >= 12 },
  { id: "lowercase", label: "One lowercase letter", test: value => /[a-z]/.test(value) },
  { id: "uppercase", label: "One uppercase letter", test: value => /[A-Z]/.test(value) },
  { id: "number", label: "One number", test: value => /\d/.test(value) },
  { id: "symbol", label: "One special character (e.g. !, @, #)", test: value => /[^A-Za-z0-9]/.test(value) }
];

export function getPasswordStrength(password) {
  const score = PASSWORD_RULES.filter(rule => rule.test(password)).length;
  const labels = ["Very weak", "Weak", "Fair", "Good", "Strong", "Very strong"];
  return { score, label: labels[score] };
}
