/**
 * Point of sale logic
 *
 * Totals, tips, the fiat to sats conversion and the sale record. No React
 * Native imports, so `npm test` runs it under plain Node.
 *
 * Every amount is a bigint in the smallest unit of its currency: sats for
 * `SATS`, otherwise the minor unit of the fiat currency (cents for USD, whole
 * yen for JPY). Records that are stored hold those bigints as decimal strings.
 */

/** The currency code of a price that is set in sats. */
export const SATS = 'SATS';

/** More than this is a typing mistake, not a sale (10 BTC). */
export const MAX_SALE_SATS = 1_000_000_000n;
export const MAX_QUANTITY = 999;
export const MAX_ITEM_NAME_LENGTH = 40;
export const TIP_PERCENTAGES = [10, 15, 20] as const;

const SATS_PER_BTC = 100_000_000n;
// The BTC price is a float. It is turned into an integer once, with this many decimals.
const PRICE_SCALE = 10_000n;
const MAX_DIGITS = 12;

const ZERO_DECIMAL = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

/** A problem the merchant can fix. The message is shown as it is. */
export class PosError extends Error {}

/** The price of one bitcoin in a fiat currency. */
export interface PosRate {
  currency: string;
  price: number;
}

/** A saved item, as it is stored. */
/** More than a shop's menu needs, and small enough to back up as one message. */
export const MAX_SAVED_ITEMS = 300;

export interface PosItem {
  id: string;
  name: string;
  /** Smallest unit of `currency`, as a decimal string. */
  price: string;
  currency: string;
}

export interface CartLine {
  /** The item id, or a generated key for a custom amount. */
  key: string;
  name: string;
  unitPrice: bigint;
  currency: string;
  quantity: number;
}

export type TipChoice =
  | { kind: 'none' }
  | { kind: 'percent'; percent: number }
  | { kind: 'custom'; amount: bigint; currency: string };

export interface Charge {
  subtotalSats: bigint;
  tipSats: bigint;
  totalSats: bigint;
}

/** A completed sale, as it is stored. */
export interface SaleRecord {
  id: string;
  paymentHash: string;
  /** Milliseconds since the epoch. */
  createdAt: number;
  lines: { name: string; quantity: number; unitPrice: string; currency: string }[];
  subtotalSats: string;
  tipSats: string;
  totalSats: string;
  /** The rate the sale was charged at, when there was one. */
  fiatCurrency?: string;
  btcPrice?: number;
}

export function currencyDecimals(currency: string): number {
  if (currency === SATS || ZERO_DECIMAL.has(currency)) return 0;
  if (THREE_DECIMAL.has(currency)) return 3;
  return 2;
}

/** How many of its smallest unit make one of the currency. No `**`: a build step may turn it into Math.pow, which rejects bigints. */
function minorPerUnit(currency: string): bigint {
  return [1n, 10n, 100n, 1000n][currencyDecimals(currency)];
}

/** The price as an integer of `PRICE_SCALE` parts, or 0n when it cannot be used. */
function scaledPrice(price: unknown): bigint {
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return 0n;
  const scaled = Math.round(price * Number(PRICE_SCALE));
  return Number.isSafeInteger(scaled) ? BigInt(scaled) : 0n;
}

/** The rate to charge at, or null when the app has no usable price. */
export function makeRate(currency: string, price: number | null | undefined): PosRate | null {
  if (typeof price !== 'number' || scaledPrice(price) <= 0n) return null;
  return { currency, price };
}

/** Keeps what can be part of an amount in this currency, as the user types. */
export function sanitizeAmountInput(text: string, currency: string): string {
  const decimals = currencyDecimals(currency);
  const cleaned = text.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  const [whole, ...rest] = cleaned.split('.');
  const digits = whole.slice(0, MAX_DIGITS);
  if (decimals === 0 || rest.length === 0) return digits;
  return `${digits}.${rest.join('').slice(0, decimals)}`;
}

/**
 * The amount a user typed, in the smallest unit of the currency. Null when the
 * text is not an amount. Zero is an amount; callers that need more check it.
 */
export function parseAmountInput(text: string, currency: string): bigint | null {
  const decimals = currencyDecimals(currency);
  const trimmed = text.trim().replace(',', '.');
  const match = /^(\d*)(?:\.(\d*))?$/.exec(trimmed);
  if (!match) return null;
  const whole = match[1];
  const fraction = match[2] ?? '';
  if (whole === '' && fraction === '') return null;
  if (whole.length > MAX_DIGITS || fraction.length > decimals) return null;
  return BigInt(whole || '0') * minorPerUnit(currency) + BigInt(fraction.padEnd(decimals, '0') || '0');
}

/** The text a user would type for this amount: the reverse of `parseAmountInput`. */
export function amountToInput(amount: bigint, currency: string): string {
  const decimals = currencyDecimals(currency);
  if (decimals === 0) return amount.toString();
  const unit = minorPerUnit(currency);
  return `${amount / unit}.${(amount % unit).toString().padStart(decimals, '0')}`;
}

/** An amount for display: "$4.50", "¥450" or "1,200 sats". */
export function formatPosAmount(amount: bigint, currency: string): string {
  if (currency === SATS) return `${amount.toLocaleString('en-US')} sats`;
  const decimals = currencyDecimals(currency);
  const value = Number(amount) / 10 ** decimals;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(decimals)} ${currency}`;
  }
}

/**
 * Fiat to sats, rounded up: a sale is never charged at less than its price, and
 * an amount above zero never becomes 0 sats. The difference is under one sat.
 */
export function fiatToSats(amount: bigint, rate: PosRate): bigint {
  if (amount < 0n) throw new PosError('An amount cannot be negative.');
  const price = scaledPrice(rate.price);
  if (price <= 0n) throw new PosError('The bitcoin price is not available.');
  const numerator = amount * SATS_PER_BTC * PRICE_SCALE;
  const denominator = price * minorPerUnit(rate.currency);
  return (numerator + denominator - 1n) / denominator;
}

/** Whether a price in this currency can be charged at this rate. */
export function isChargeable(currency: string, rate: PosRate | null): boolean {
  return currency === SATS || (rate != null && rate.currency === currency);
}

function checkLine(line: CartLine): void {
  if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_QUANTITY) {
    throw new PosError(`The quantity of ${line.name} is not valid.`);
  }
  if (line.unitPrice <= 0n) throw new PosError(`The price of ${line.name} is not valid.`);
}

/** What the lines add up to: the part priced in sats and the part priced in `fiatCurrency`. */
export function cartSubtotals(
  lines: CartLine[],
  fiatCurrency: string
): { sats: bigint; fiat: bigint; unchargeable: CartLine[] } {
  let sats = 0n;
  let fiat = 0n;
  const unchargeable: CartLine[] = [];
  for (const line of lines) {
    checkLine(line);
    const total = line.unitPrice * BigInt(line.quantity);
    if (line.currency === SATS) sats += total;
    else if (line.currency === fiatCurrency) fiat += total;
    else unchargeable.push(line);
  }
  return { sats, fiat, unchargeable };
}

/** A tip percentage of an amount in sats, rounded to the nearest sat. */
export function percentTip(subtotalSats: bigint, percent: number): bigint {
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new PosError('The tip percentage is not valid.');
  }
  if (subtotalSats < 0n) throw new PosError('An amount cannot be negative.');
  return (subtotalSats * BigInt(percent) + 50n) / 100n;
}

/**
 * The sats to invoice for a sale. Throws a `PosError` rather than return a
 * charge that cannot be invoiced.
 *
 * The fiat part of the sale is converted once. A custom fiat tip is the
 * difference that adding it makes to that one conversion, so the total is
 * exactly what the subtotal plus the tip converts to.
 */
export function computeCharge(lines: CartLine[], tip: TipChoice, rate: PosRate | null): Charge {
  if (lines.length === 0) throw new PosError('Add an amount or an item first.');
  const { sats, fiat, unchargeable } = cartSubtotals(lines, rate?.currency ?? SATS);
  if (unchargeable.length > 0) {
    const line = unchargeable[0];
    throw new PosError(
      rate
        ? `${line.name} is priced in ${line.currency}, but the wallet is set to ${rate.currency}. Remove it or change its price.`
        : `${line.name} is priced in ${line.currency}, and the bitcoin price is not available. Remove it or price it in sats.`
    );
  }
  const fiatSats = fiat > 0n && rate ? fiatToSats(fiat, rate) : 0n;
  const subtotalSats = sats + fiatSats;
  if (subtotalSats <= 0n) throw new PosError('The total must be more than zero.');

  let tipSats = 0n;
  if (tip.kind === 'percent') {
    tipSats = percentTip(subtotalSats, tip.percent);
  } else if (tip.kind === 'custom') {
    if (tip.amount < 0n) throw new PosError('A tip cannot be negative.');
    if (tip.currency === SATS) tipSats = tip.amount;
    else if (rate && rate.currency === tip.currency) tipSats = fiatToSats(fiat + tip.amount, rate) - fiatSats;
    else throw new PosError(`A tip in ${tip.currency} cannot be charged right now.`);
  }

  const totalSats = subtotalSats + tipSats;
  if (totalSats > MAX_SALE_SATS) throw new PosError('This total is too large to charge.');
  return { subtotalSats, tipSats, totalSats };
}

function clampQuantity(quantity: number): number {
  return Math.min(MAX_QUANTITY, Math.max(1, Math.trunc(quantity)));
}

/** The cart after a tap on a saved item: one more of it. */
export function addItemToCart(lines: CartLine[], item: PosItem): CartLine[] {
  const unitPrice = BigInt(item.price);
  const existing = lines.find((l) => l.key === item.id);
  // An item whose price was edited mid-sale starts a new count at the new price.
  if (existing && existing.unitPrice === unitPrice && existing.currency === item.currency) {
    return lines.map((l) => (l === existing ? { ...l, name: item.name, quantity: clampQuantity(l.quantity + 1) } : l));
  }
  return [
    ...lines.filter((l) => l !== existing),
    { key: item.id, name: item.name, unitPrice, currency: item.currency, quantity: 1 },
  ];
}

/** The cart with a new quantity for one line. Zero or less removes the line. */
export function setLineQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (!(quantity >= 1)) return lines.filter((l) => l.key !== key);
  return lines.map((l) => (l.key === key ? { ...l, quantity: clampQuantity(quantity) } : l));
}

/** "2 × Coffee, Muffin", cut to `maxLength`. */
export function describeLines(lines: { name: string; quantity: number }[], maxLength = 100): string {
  const text = lines.map((l) => (l.quantity > 1 ? `${l.quantity} × ${l.name}` : l.name)).join(', ');
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** A name and price the user typed for an item, checked. */
export function validateItem(
  name: string,
  priceText: string,
  currency: string
): { name: string; price: string; currency: string } {
  const trimmed = name.trim();
  if (!trimmed) throw new PosError('Enter a name.');
  if (trimmed.length > MAX_ITEM_NAME_LENGTH) throw new PosError('This name is too long.');
  const price = parseAmountInput(priceText, currency);
  if (price == null || price <= 0n) throw new PosError('Enter a price above zero.');
  if (currency === SATS && price > MAX_SALE_SATS) throw new PosError('This price is too large.');
  return { name: trimmed, price: price.toString(), currency };
}

export function buildSaleRecord(input: {
  id: string;
  paymentHash: string;
  createdAt: number;
  lines: CartLine[];
  charge: Charge;
  rate: PosRate | null;
}): SaleRecord {
  const { charge, rate } = input;
  if (charge.totalSats <= 0n || charge.tipSats < 0n || charge.subtotalSats + charge.tipSats !== charge.totalSats) {
    throw new PosError('The sale amounts do not add up.');
  }
  return {
    id: input.id,
    paymentHash: input.paymentHash,
    createdAt: input.createdAt,
    lines: input.lines.map((l) => ({
      name: l.name,
      quantity: l.quantity,
      unitPrice: l.unitPrice.toString(),
      currency: l.currency,
    })),
    subtotalSats: charge.subtotalSats.toString(),
    tipSats: charge.tipSats.toString(),
    totalSats: charge.totalSats.toString(),
    ...(rate ? { fiatCurrency: rate.currency, btcPrice: rate.price } : {}),
  };
}

/** Whether a received payment is the one an invoice asked for. */
export function isPaymentFor(
  payment: { type: string; status: string; paymentHash?: string; invoice?: string },
  invoice: { paymentHash: string; bolt11: string }
): boolean {
  if (payment.type !== 'receive' || payment.status !== 'completed') return false;
  if (payment.paymentHash && payment.paymentHash.toLowerCase() === invoice.paymentHash.toLowerCase()) return true;
  return !!payment.invoice && payment.invoice.toLowerCase() === invoice.bolt11.toLowerCase();
}

/** Reads a saved list of items. Anything that is not a well-formed item is left out. */
export function parseSavedItems(text: string): PosItem[] | null {
  try {
    const data = JSON.parse(text) as { items?: unknown };
    if (!Array.isArray(data.items)) return null;
    const items: PosItem[] = [];
    const seen = new Set<string>();
    for (const entry of data.items as Record<string, unknown>[]) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, name, price, currency } = entry;
      if (typeof id !== 'string' || !id || seen.has(id)) continue;
      if (typeof name !== 'string' || !name.trim() || name.length > MAX_ITEM_NAME_LENGTH) continue;
      if (typeof price !== 'string' || !/^[1-9][0-9]{0,17}$/.test(price)) continue;
      if (typeof currency !== 'string' || !/^[A-Za-z]{3,5}$/.test(currency)) continue;
      seen.add(id);
      items.push({ id, name, price, currency });
      if (items.length >= MAX_SAVED_ITEMS) break;
    }
    return items;
  } catch {
    return null;
  }
}
