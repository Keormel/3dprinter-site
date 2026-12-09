import { Decimal } from 'decimal.js';

/** Money helpers. All arithmetic uses decimal.js; values leave the API as strings ("45.00"). */
export const D = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
export type DecimalValue = InstanceType<typeof D>;

export function toMoney(value: Decimal.Value | { toString(): string }): DecimalValue {
  return new D(value.toString()).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

export function moneyString(value: Decimal.Value | { toString(): string } | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return toMoney(value).toFixed(2);
}

export function formatMoney(value: Decimal.Value | { toString(): string }, currency: string): string {
  const symbol: Record<string, string> = { EUR: '€', USD: '$', MDL: 'MDL ', RON: 'RON ', GBP: '£' };
  return `${symbol[currency] ?? `${currency} `}${toMoney(value).toFixed(2)}`;
}
