// Amounts as the panel shows them. Wiro bills in US dollars. A build sold
// through an app store shows them as Wiro credits, 1 credit = $0.01: a balance
// rounds down, a price rounds up, and a price per second, character or token
// keeps its decimals, which rounding would multiply. The panel sets the unit
// once, when it opens (ui/app.tsx).

export type MoneyUnit = 'usd' | 'credits';

let unit: MoneyUnit = 'usd';

export function setMoneyUnit(next: MoneyUnit): void {
  unit = next;
}

export function moneyUnit(): MoneyUnit {
  return unit;
}

// 0.29 * 100 is 28.999999999999996: a hair of float error must not lose or add a credit.
const EPSILON = 1e-6;

function creditWord(count: string): string {
  return `${count} ${count === '1' ? 'credit' : 'credits'}`;
}

/** Dollars as whole credits, whatever the unit: "1,234 credits". A balance rounds down, a price up. */
export function credits(usd: number, round: 'down' | 'up'): string {
  const count = round === 'down' ? Math.floor(usd * 100 + EPSILON) : Math.ceil(usd * 100 - EPSILON);
  return creditWord(Math.max(0, count).toLocaleString('en-US'));
}

/** A price or a charge: "$0.20", "$0.0042", or "20 credits" rounded up. */
export function formatUsd(amount: number): string {
  if (unit === 'credits') return credits(amount, 'up');
  if (amount === 0) return '$0';
  if (amount >= 1) return `$${amount.toFixed(2)}`;
  if (amount >= 0.01) return `$${trimZeros(amount.toFixed(3))}`;
  return `$${trimZeros(amount.toPrecision(3))}`;
}

/** A price per second, character, token or block: as formatUsd, but credits keep their decimals ("0.05 credits"). */
export function formatRate(amount: number): string {
  if (unit !== 'credits') return formatUsd(amount);
  return creditWord(creditNumber(amount * 100));
}

/** A balance: "$12.34", or "1,234 credits" rounded down. */
export function formatBalance(amount: number): string {
  if (unit === 'credits') return credits(amount, 'down');
  return `$${amount.toFixed(2)}`;
}

/** Wiro's own words with dollar amounts in them (a price row's note, a spend limit), with credits in a store build. */
export function inUnit(text: string): string;
export function inUnit(text: string | undefined): string | undefined;
export function inUnit(text: string | undefined): string | undefined {
  if (unit !== 'credits' || !text) return text;
  return text.replace(/\$\s?(\d[\d,]*(?:\.\d+)?)/g, (_, value: string) => formatRate(Number(value.replace(/,/g, ''))));
}

function creditNumber(count: number): string {
  if (count >= 1) return Number(count.toFixed(2)).toLocaleString('en-US', { maximumFractionDigits: 2 });
  return String(Number(count.toPrecision(3)));
}

function trimZeros(value: string): string {
  if (!value.includes('.')) return value;
  const trimmed = value.replace(/0+$/, '').replace(/\.$/, '');
  // Keep cents readable: 0.2 → 0.20.
  return /\.\d$/.test(trimmed) ? `${trimmed}0` : trimmed;
}
