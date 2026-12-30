// Run with `npm test` (Node strips the types from pos.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SATS,
  MAX_SALE_SATS,
  PosError,
  addItemToCart,
  parseSavedItems,
  amountToInput,
  buildSaleRecord,
  cartSubtotals,
  computeCharge,
  currencyDecimals,
  describeLines,
  fiatToSats,
  formatPosAmount,
  isChargeable,
  isPaymentFor,
  makeRate,
  parseAmountInput,
  percentTip,
  sanitizeAmountInput,
  setLineQuantity,
  validateItem,
} from './pos.ts';

const usd = { currency: 'USD', price: 100_000 };
const line = (over = {}) => ({ key: 'a', name: 'Coffee', unitPrice: 450n, currency: 'USD', quantity: 1, ...over });
const none = { kind: 'none' };

test('currencyDecimals', () => {
  assert.equal(currencyDecimals('USD'), 2);
  assert.equal(currencyDecimals('JPY'), 0);
  assert.equal(currencyDecimals('KRW'), 0);
  assert.equal(currencyDecimals('KWD'), 3);
  assert.equal(currencyDecimals(SATS), 0);
});

test('makeRate refuses a price that cannot be used', () => {
  assert.deepEqual(makeRate('USD', 100_000), usd);
  for (const bad of [null, undefined, 0, -1, NaN, Infinity, 0.00001]) assert.equal(makeRate('USD', bad), null);
});

test('parseAmountInput', () => {
  assert.equal(parseAmountInput('4.50', 'USD'), 450n);
  assert.equal(parseAmountInput('4,5', 'USD'), 450n);
  assert.equal(parseAmountInput('4', 'USD'), 400n);
  assert.equal(parseAmountInput('.5', 'USD'), 50n);
  assert.equal(parseAmountInput('4.', 'USD'), 400n);
  assert.equal(parseAmountInput('0', 'USD'), 0n);
  assert.equal(parseAmountInput('450', 'JPY'), 450n);
  assert.equal(parseAmountInput('1200', SATS), 1200n);
  assert.equal(parseAmountInput('1.234', 'KWD'), 1234n);
  // 0.1 + 0.2 style float errors cannot happen: the text is never a float.
  assert.equal(parseAmountInput('0.29', 'USD'), 29n);
  assert.equal(parseAmountInput('1.15', 'USD'), 115n);
  for (const bad of ['', ' ', '.', 'abc', '-1', '1.234', '1e3', '1.2.3', '+1', '1 2', '1234567890123']) {
    assert.equal(parseAmountInput(bad, 'USD'), null, `"${bad}"`);
  }
  assert.equal(parseAmountInput('4.5', 'JPY'), null);
  assert.equal(parseAmountInput('1.5', SATS), null);
});

test('sanitizeAmountInput keeps only what parses', () => {
  assert.equal(sanitizeAmountInput('4.505', 'USD'), '4.50');
  assert.equal(sanitizeAmountInput('4,5', 'USD'), '4.5');
  assert.equal(sanitizeAmountInput('$4.5a', 'USD'), '4.5');
  assert.equal(sanitizeAmountInput('1.2.3', 'USD'), '1.23');
  assert.equal(sanitizeAmountInput('4.5', 'JPY'), '4');
  assert.equal(sanitizeAmountInput('-12x', SATS), '12');
  assert.equal(sanitizeAmountInput('4.', 'USD'), '4.');
  for (const text of ['4.505', '$4,5', '1.2.3', '99999999999999999', '.']) {
    for (const currency of ['USD', 'JPY', SATS, 'KWD']) {
      const clean = sanitizeAmountInput(text, currency);
      if (clean !== '' && clean !== '.') assert.notEqual(parseAmountInput(clean, currency), null, `${text} ${currency}`);
    }
  }
});

test('amountToInput reverses parseAmountInput', () => {
  assert.equal(amountToInput(450n, 'USD'), '4.50');
  assert.equal(amountToInput(5n, 'USD'), '0.05');
  assert.equal(amountToInput(450n, 'JPY'), '450');
  assert.equal(amountToInput(1200n, SATS), '1200');
  for (const [amount, currency] of [[1n, 'USD'], [123456n, 'USD'], [7n, 'KWD'], [99n, SATS]]) {
    assert.equal(parseAmountInput(amountToInput(amount, currency), currency), amount);
  }
});

test('formatPosAmount', () => {
  assert.equal(formatPosAmount(450n, 'USD'), '$4.50');
  assert.equal(formatPosAmount(123456n, 'USD'), '$1,234.56');
  assert.equal(formatPosAmount(450n, 'JPY'), '¥450');
  assert.equal(formatPosAmount(1200n, SATS), '1,200 sats');
});

test('fiatToSats', () => {
  // $4.50 at $100,000 is exactly 4,500 sats.
  assert.equal(fiatToSats(450n, usd), 4500n);
  assert.equal(fiatToSats(0n, usd), 0n);
  // ¥450 at ¥15,000,000.
  assert.equal(fiatToSats(450n, { currency: 'JPY', price: 15_000_000 }), 3000n);
  // Rounds up, never down: 1 cent at $97,123.45 is 10.296... sats.
  assert.equal(fiatToSats(1n, { currency: 'USD', price: 97_123.45 }), 11n);
  // Never 0 sats for an amount above zero, even when a sat is worth more than a cent.
  assert.equal(fiatToSats(1n, { currency: 'USD', price: 5_000_000 }), 1n);
  // At most one sat above the exact value.
  for (const price of [97_123.45, 31_999.99, 250_000.5, 1_234_567.89]) {
    for (const cents of [1n, 99n, 450n, 1999n, 123456n]) {
      const sats = fiatToSats(cents, { currency: 'USD', price });
      const exact = (Number(cents) / 100 / price) * 1e8;
      assert.ok(Number(sats) >= exact - 1e-6 && Number(sats) < exact + 1 + 1e-6, `${cents} at ${price}: ${sats} vs ${exact}`);
    }
  }
  assert.throws(() => fiatToSats(-1n, usd), PosError);
  assert.throws(() => fiatToSats(100n, { currency: 'USD', price: 0 }), PosError);
  assert.throws(() => fiatToSats(100n, { currency: 'USD', price: NaN }), PosError);
});

test('isChargeable', () => {
  assert.equal(isChargeable(SATS, null), true);
  assert.equal(isChargeable('USD', null), false);
  assert.equal(isChargeable('USD', usd), true);
  assert.equal(isChargeable('EUR', usd), false);
});

test('cartSubtotals splits sats and fiat', () => {
  const lines = [
    line({ quantity: 2 }),
    line({ key: 'b', unitPrice: 1000n, currency: SATS, quantity: 3 }),
    line({ key: 'c', currency: 'EUR' }),
  ];
  const totals = cartSubtotals(lines, 'USD');
  assert.equal(totals.fiat, 900n);
  assert.equal(totals.sats, 3000n);
  assert.deepEqual(totals.unchargeable.map((l) => l.key), ['c']);
});

test('percentTip rounds to the nearest sat', () => {
  assert.equal(percentTip(4500n, 10), 450n);
  assert.equal(percentTip(4500n, 15), 675n);
  assert.equal(percentTip(4500n, 20), 900n);
  assert.equal(percentTip(4500n, 0), 0n);
  assert.equal(percentTip(1n, 10), 0n);
  assert.equal(percentTip(5n, 10), 1n);
  assert.equal(percentTip(33n, 15), 5n);
  for (const bad of [-1, 101, 12.5, NaN]) assert.throws(() => percentTip(100n, bad), PosError);
});

test('computeCharge: fiat sale', () => {
  const lines = [line({ quantity: 2 }), line({ key: 'b', name: 'Muffin', unitPrice: 325n })];
  assert.deepEqual(computeCharge(lines, none, usd), { subtotalSats: 12250n, tipSats: 0n, totalSats: 12250n });
  assert.deepEqual(computeCharge(lines, { kind: 'percent', percent: 20 }, usd), {
    subtotalSats: 12250n,
    tipSats: 2450n,
    totalSats: 14700n,
  });
});

test('computeCharge converts the fiat part once, not line by line', () => {
  // Three lines of 1 cent at a price where a cent is 10.29... sats. Line by line would be 33.
  const rate = { currency: 'USD', price: 97_123.45 };
  const lines = [line({ unitPrice: 1n }), line({ key: 'b', unitPrice: 1n }), line({ key: 'c', unitPrice: 1n })];
  assert.equal(computeCharge(lines, none, rate).subtotalSats, 31n);
});

test('computeCharge: sats sale with no rate', () => {
  const lines = [line({ unitPrice: 2100n, currency: SATS, quantity: 2 })];
  assert.deepEqual(computeCharge(lines, { kind: 'percent', percent: 15 }, null), {
    subtotalSats: 4200n,
    tipSats: 630n,
    totalSats: 4830n,
  });
  assert.equal(computeCharge(lines, { kind: 'custom', amount: 100n, currency: SATS }, null).totalSats, 4300n);
});

test('computeCharge: mixed sats and fiat lines', () => {
  const lines = [line(), line({ key: 'b', unitPrice: 1000n, currency: SATS })];
  assert.equal(computeCharge(lines, none, usd).totalSats, 5500n);
});

test('computeCharge: custom fiat tip is part of the one conversion', () => {
  const rate = { currency: 'USD', price: 97_123.45 };
  const lines = [line()];
  const charge = computeCharge(lines, { kind: 'custom', amount: 100n, currency: 'USD' }, rate);
  assert.equal(charge.subtotalSats, fiatToSats(450n, rate));
  assert.equal(charge.totalSats, fiatToSats(550n, rate));
  assert.equal(charge.tipSats, charge.totalSats - charge.subtotalSats);
  assert.equal(computeCharge(lines, { kind: 'custom', amount: 0n, currency: 'USD' }, rate).tipSats, 0n);
});

test('computeCharge never returns a charge that cannot be invoiced', () => {
  const tipUsd = { kind: 'custom', amount: 100n, currency: 'USD' };
  assert.throws(() => computeCharge([], none, usd), PosError);
  assert.throws(() => computeCharge([line({ unitPrice: 0n })], none, usd), PosError);
  assert.throws(() => computeCharge([line({ unitPrice: -5n })], none, usd), PosError);
  assert.throws(() => computeCharge([line({ quantity: 0 })], none, usd), PosError);
  assert.throws(() => computeCharge([line({ quantity: 1.5 })], none, usd), PosError);
  assert.throws(() => computeCharge([line({ quantity: 1000 })], none, usd), PosError);
  // Fiat price with no rate, or with a rate in another currency.
  assert.throws(() => computeCharge([line()], none, null), /bitcoin price is not available/);
  assert.throws(() => computeCharge([line({ currency: 'EUR' })], none, usd), /priced in EUR/);
  assert.throws(() => computeCharge([line({ currency: SATS })], tipUsd, null), PosError);
  assert.throws(() => computeCharge([line()], { kind: 'custom', amount: -1n, currency: SATS }, usd), PosError);
  assert.throws(() => computeCharge([line()], { kind: 'percent', percent: 150 }, usd), PosError);
  assert.throws(() => computeCharge([line({ unitPrice: MAX_SALE_SATS + 1n, currency: SATS })], none, null), /too large/);
  // The smallest sale there is still invoices at least 1 sat.
  assert.equal(computeCharge([line({ unitPrice: 1n })], none, { currency: 'USD', price: 9_000_000 }).totalSats, 1n);
});

test('addItemToCart and setLineQuantity', () => {
  const coffee = { id: 'a', name: 'Coffee', price: '450', currency: 'USD' };
  let lines = addItemToCart([], coffee);
  lines = addItemToCart(lines, coffee);
  lines = addItemToCart(lines, { id: 'b', name: 'Muffin', price: '325', currency: 'USD' });
  assert.deepEqual(lines.map((l) => [l.key, l.quantity, l.unitPrice]), [['a', 2, 450n], ['b', 1, 325n]]);

  // A changed price replaces the line and does not charge the old count at the new price.
  const repriced = addItemToCart(lines, { ...coffee, price: '500' });
  assert.deepEqual(repriced.map((l) => [l.key, l.quantity, l.unitPrice]), [['b', 1, 325n], ['a', 1, 500n]]);

  assert.equal(setLineQuantity(lines, 'a', 5)[0].quantity, 5);
  assert.equal(setLineQuantity(lines, 'a', 5000)[0].quantity, 999);
  assert.deepEqual(setLineQuantity(lines, 'a', 0).map((l) => l.key), ['b']);
  assert.deepEqual(setLineQuantity(lines, 'a', NaN).map((l) => l.key), ['b']);
  assert.equal(lines[0].quantity, 2, 'the input is not changed');
});

test('describeLines', () => {
  assert.equal(describeLines([{ name: 'Coffee', quantity: 2 }, { name: 'Muffin', quantity: 1 }]), '2 × Coffee, Muffin');
  const long = describeLines([{ name: 'x'.repeat(200), quantity: 1 }], 50);
  assert.equal(long.length, 50);
  assert.ok(long.endsWith('…'));
});

test('validateItem', () => {
  assert.deepEqual(validateItem('  Coffee ', '4.50', 'USD'), { name: 'Coffee', price: '450', currency: 'USD' });
  assert.deepEqual(validateItem('Tea', '2100', SATS), { name: 'Tea', price: '2100', currency: SATS });
  assert.throws(() => validateItem(' ', '4.50', 'USD'), /name/);
  assert.throws(() => validateItem('x'.repeat(41), '4.50', 'USD'), /too long/);
  for (const bad of ['', '0', '0.00', 'abc', '-4', '4.505']) {
    assert.throws(() => validateItem('Coffee', bad, 'USD'), /price/, bad);
  }
});

test('buildSaleRecord is JSON-safe and keeps the amounts', () => {
  const lines = [line({ quantity: 2 })];
  const charge = computeCharge(lines, { kind: 'percent', percent: 10 }, usd);
  const record = buildSaleRecord({ id: 's1', paymentHash: 'abc', createdAt: 1700000000000, lines, charge, rate: usd });
  assert.deepEqual(JSON.parse(JSON.stringify(record)), {
    id: 's1',
    paymentHash: 'abc',
    createdAt: 1700000000000,
    lines: [{ name: 'Coffee', quantity: 2, unitPrice: '450', currency: 'USD' }],
    subtotalSats: '9000',
    tipSats: '900',
    totalSats: '9900',
    fiatCurrency: 'USD',
    btcPrice: 100000,
  });
  const noRate = buildSaleRecord({ id: 's2', paymentHash: 'h', createdAt: 1, lines, charge, rate: null });
  assert.equal('fiatCurrency' in noRate, false);
  assert.throws(
    () => buildSaleRecord({ id: 's3', paymentHash: 'h', createdAt: 1, lines, charge: { ...charge, totalSats: 1n }, rate: usd }),
    PosError
  );
  assert.throws(
    () => buildSaleRecord({ id: 's4', paymentHash: 'h', createdAt: 1, lines, charge: { subtotalSats: 0n, tipSats: 0n, totalSats: 0n }, rate: usd }),
    PosError
  );
});

test('isPaymentFor', () => {
  const invoice = { paymentHash: 'AB12', bolt11: 'lnbc1xyz' };
  const paid = { type: 'receive', status: 'completed', paymentHash: 'ab12' };
  assert.equal(isPaymentFor(paid, invoice), true);
  assert.equal(isPaymentFor({ ...paid, paymentHash: 'other', invoice: 'LNBC1XYZ' }, invoice), true);
  assert.equal(isPaymentFor({ ...paid, status: 'pending' }, invoice), false);
  assert.equal(isPaymentFor({ ...paid, status: 'failed' }, invoice), false);
  assert.equal(isPaymentFor({ ...paid, type: 'send' }, invoice), false);
  assert.equal(isPaymentFor({ ...paid, paymentHash: 'other' }, invoice), false);
  assert.equal(isPaymentFor({ type: 'receive', status: 'completed' }, invoice), false);
});

test('parseSavedItems keeps well-formed items only', () => {
  const good = { id: 'a', name: 'Coffee', price: '325', currency: 'USD' };
  assert.deepEqual(
    parseSavedItems(JSON.stringify({ items: [
      good,
      { ...good },                                   // the same id again
      { id: 'b', name: 'Tea', price: '2100', currency: 'SATS' },
      { id: 'c', name: '', price: '1', currency: 'USD' },
      { id: 'd', name: 'Free', price: '0', currency: 'USD' },
      { id: 'e', name: 'Odd', price: '1.5', currency: 'USD' },
      { id: 'f', name: 'Odd', price: 5, currency: 'USD' },
      { id: 'g', name: 'Odd', price: '5', currency: '$' },
      null,
      'text',
    ] })),
    [good, { id: 'b', name: 'Tea', price: '2100', currency: 'SATS' }]
  );
  assert.deepEqual(parseSavedItems('{"items":[]}'), []);
  assert.equal(parseSavedItems('{"items":{}}'), null);
  assert.equal(parseSavedItems('not json'), null);
});
