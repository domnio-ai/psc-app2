/**
 * The reason an unavailable button gives, for its title (shown on hover and read
 * out as its description). Nothing while the button can be used. Otherwise the
 * first rule whose condition holds; if none does, the last rule's reason.
 */
export function whyDisabled(disabled: unknown, ...rules: Array<[unknown, string]>): string | undefined {
  if (!disabled) return undefined;
  for (const [condition, reason] of rules) if (condition) return reason;
  return rules.length ? rules[rules.length - 1][1] : undefined;
}
