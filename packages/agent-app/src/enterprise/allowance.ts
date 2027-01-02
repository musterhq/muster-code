/** Words for the existing chat budget meter. Tokens always; money when the site sets a daily chat allowance. */
export type Allowance = { used: number; limit: number; day: string; spent?: number; allowance?: number; currency?: string };

export function money(amount: number, currency: string, locale?: string) {
  try {
    return new Intl.NumberFormat(locale, {style: 'currency', currency, minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
      maximumFractionDigits: 2}).format(amount);
  } catch {
    return currency + ' ' + amount.toLocaleString(locale);
  }
}

function priced(b: Allowance): b is Allowance & {spent: number; allowance: number; currency: string} {
  return typeof b.spent === 'number' && typeof b.allowance === 'number' && b.allowance > 0 && typeof b.currency === 'string';
}

/** Whole percent of the tighter of the two limits. */
export function allowanceUsage(b: Allowance) {
  const share = Math.max(b.used / b.limit, priced(b) ? b.spent / b.allowance : 0);
  return Math.floor(100 * share);
}

export function allowanceSpent(b: Allowance) {
  return b.used >= b.limit || (priced(b) && b.spent >= b.allowance);
}

/** "You've used ₹420 of your ₹500 daily chat allowance" or "You've used 8,100 of your 10,000 daily chat tokens". */
export function allowanceSentence(b: Allowance, locale?: string) {
  return priced(b)
    ? `You've used ${money(b.spent, b.currency, locale)} of your ${money(b.allowance, b.currency, locale)} daily chat allowance`
    : `You've used ${b.used.toLocaleString(locale)} of your ${b.limit.toLocaleString(locale)} daily chat tokens`;
}

/** The short settings line: "Daily chat allowance · ₹420 of ₹500 used". */
export function allowanceLine(b: Allowance, locale?: string) {
  return priced(b)
    ? `Daily chat allowance · ${money(b.spent, b.currency, locale)} of ${money(b.allowance, b.currency, locale)} used`
    : `Daily chat allowance · ${b.used.toLocaleString(locale)} of ${b.limit.toLocaleString(locale)} tokens used`;
}
