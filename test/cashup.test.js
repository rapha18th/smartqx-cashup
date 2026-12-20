import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  toCents,
  formatMoney,
  lineAmountCents,
  lineQuantity,
  findDuplicateIndexes,
  computeCashup,
} from '../src/cashup.js';
import { buildSummary } from '../src/summary.js';

test('toCents parses numbers and money strings', () => {
  assert.equal(toCents(3.5), 350);
  assert.equal(toCents(0), 0);
  assert.equal(toCents('R3.50'), 350);
  assert.equal(toCents('$1 245'), 124500);
  assert.equal(toCents('R1 245'), 124500);
  assert.equal(toCents('1245,50'), 124550);
  assert.equal(toCents('R50'), 5000);
  assert.equal(toCents(12.34), 1234);
});

test('toCents rounds fractional cents predictably', () => {
  assert.equal(toCents(3.006), 301);
  assert.equal(toCents('2.999'), 300);
  assert.equal(toCents(1.006), 101);
});

test('toCents rejects garbage and negatives', () => {
  assert.equal(toCents(null), null);
  assert.equal(toCents(undefined), null);
  assert.equal(toCents(''), null);
  assert.equal(toCents('abc'), null);
  assert.equal(toCents(-5), null);
  assert.equal(toCents('-R5'), null);
});

test('formatMoney renders cents with the right symbol and sign', () => {
  assert.equal(formatMoney(123456, 'ZAR'), 'R1234.56');
  assert.equal(formatMoney(69, 'USD'), '$0.69');
  assert.equal(formatMoney(-2000, 'ZAR'), '-R20.00');
  assert.equal(formatMoney(0, 'ZAR'), 'R0.00');
  assert.equal(formatMoney(null, 'ZAR'), '-');
});

test('lineAmountCents prefers explicit amount, falls back to qty * unit_price', () => {
  assert.equal(lineAmountCents({ qty: 14, unit_price: '22.00', amount: null }), 30800);
  assert.equal(lineAmountCents({ qty: 30, unit_price: 'R3.50', amount: 'R100' }), 10000);
  assert.equal(lineAmountCents({ qty: 6, unit_price: 32 }), 19200);
  assert.equal(lineAmountCents({ unit_price: '22.00' }), 2200); // no qty: one unit
  assert.equal(lineAmountCents({ qty: 2 }), null); // no price at all
  assert.equal(lineAmountCents(null), null);
});

test('lineQuantity reads numbers, numeric strings, rejects junk', () => {
  assert.equal(lineQuantity({ qty: 3 }), 3);
  assert.equal(lineQuantity({ qty: '2' }), 2);
  assert.equal(lineQuantity({ qty: '2 trays' }), null);
  assert.equal(lineQuantity({}), null);
});

test('full cashup: expected cash, variance, methods, top items', () => {
  const lines = [
    { kind: 'sale', item: 'bread', qty: 14, unit_price: '22.00', amount: null, method: 'cash' },
    { kind: 'sale', item: 'eggs', qty: 30, unit_price: 'R3.50', amount: null, method: 'cash' },
    { kind: 'sale', item: '2L Coke', qty: 6, unit_price: '32.00', amount: null, method: 'cash' },
    { kind: 'sale', item: 'airtime', qty: null, unit_price: null, amount: 'R150', method: 'cash' },
    { kind: 'sale', item: 'card sales', qty: null, unit_price: null, amount: '95.00', method: 'card' },
    { kind: 'expense', item: 'taxi', qty: null, unit_price: null, amount: 'R120', method: 'cash' },
    { kind: 'stock_purchase', item: 'egg crates', qty: 2, unit_price: null, amount: 'R180', method: 'cash' },
    { kind: 'credit_given', item: 'bread', qty: 2, unit_price: '22.00', amount: null, method: 'account', who: 'Mrs Dube' },
    { kind: 'credit_repaid', item: 'old debt', qty: null, unit_price: null, amount: 'R60', method: 'cash', who: 'Sipho' },
  ];
  const r = computeCashup(lines, { opening_float: '300', counted_cash: '1046', currency: 'ZAR' });

  // cash sales: 14x2200 + 30x350 + 6x3200 + 15000 = 30800+10500+19200+15000 = 75500
  assert.equal(r.sales_by_method.cash, 75500);
  assert.equal(r.sales_by_method.card, 9500);
  assert.equal(r.sales_by_method.account, 0);
  assert.equal(r.total_sales, 85000);
  assert.equal(r.total_expenses, 12000);
  assert.equal(r.total_stock_purchases, 18000);
  assert.equal(r.total_credit_given, 4400);
  assert.equal(r.total_credit_repaid, 6000);
  // expected = 30000 + 75500 + 6000 + 0 - 12000 - 18000 - 0 = 81500
  assert.equal(r.expected_cash, 81500);
  assert.equal(r.variance, 104600 - 81500);

  assert.equal(r.gross_takings, 85000);
  assert.deepEqual(r.top_items, [
    { item: 'bread', amount: 30800 }, // sales only; credit-given bread is a different kind
    { item: '2L Coke', amount: 19200 },
    { item: 'airtime', amount: 15000 },
  ]);
});

test('extractor-style cents options are not converted twice', () => {
  const lines = [
    { kind: 'sale', item: 'goods', qty: null, unit_price: null, amount: '65', method: 'cash' },
  ];
  const r = computeCashup(lines, {
    opening_float_cents: 2000,
    counted_cash_cents: 8500,
    currency: 'USD',
  });
  assert.equal(r.opening_float, 2000);
  assert.equal(r.counted_cash, 8500);
  assert.equal(r.expected_cash, 8500);
  assert.equal(r.variance, 0);
  assert.equal(formatMoney(r.expected_cash, r.currency), '$85.00');
});

test('variance is null when counted cash is not given', () => {
  const r = computeCashup([{ kind: 'sale', item: 'x', amount: 'R10', method: 'cash' }], {});
  assert.equal(r.variance, null);
  assert.equal(r.counted_cash, null);
  assert.equal(r.expected_cash, 1000);
});

test('non-cash expenses and stock purchases do not drain the till', () => {
  const lines = [
    { kind: 'sale', item: 'x', amount: 'R100', method: 'cash' },
    { kind: 'expense', item: 'electricity', amount: 'R150', method: 'ecocash' },
    { kind: 'stock_purchase', item: 'stock', amount: 'R80', method: 'transfer' },
  ];
  const r = computeCashup(lines, { opening_float: 0, counted_cash: '100' });
  assert.equal(r.expected_cash, 10000); // only the cash sale counts in the till
  assert.equal(r.variance, 0);
});

test('non-cash credit repayment does not enter the till', () => {
  const lines = [
    { kind: 'sale', item: 'x', amount: 'R50', method: 'cash' },
    { kind: 'credit_repaid', item: 'old debt', amount: 'R70', method: 'ecocash' },
  ];
  const r = computeCashup(lines, { opening_float: 0 });
  assert.equal(r.expected_cash, 5000);
  assert.equal(r.total_credit_repaid, 7000);
});

test('cash_in and cash_out move the till', () => {
  const lines = [
    { kind: 'cash_in', item: 'top up', amount: 'R500', method: 'cash' },
    { kind: 'cash_out', item: 'draw', amount: 'R200', method: 'cash' },
  ];
  const r = computeCashup(lines, { opening_float: '100' });
  assert.equal(r.expected_cash, 10000 + 50000 - 20000);
});

test('flags: variance beyond R20', () => {
  const r = computeCashup([{ kind: 'sale', item: 'x', amount: 'R100', method: 'cash' }], {
    opening_float: 0,
    counted_cash: '80', // R20 short exactly -> not flagged
  });
  assert.equal(r.flags.length, 0);

  const r2 = computeCashup([{ kind: 'sale', item: 'x', amount: 'R100', method: 'cash' }], {
    opening_float: 0,
    counted_cash: '79.99',
  });
  assert.equal(r2.flags.length, 1);
  assert.match(r2.flags[0], /short/);
});

test('flags: variance beyond $2 for USD', () => {
  const r = computeCashup([{ kind: 'sale', item: 'x', amount: '$10', method: 'cash' }], {
    opening_float: 0,
    counted_cash: '7.50',
    currency: 'USD',
  });
  assert.equal(r.flags.length, 1);
  assert.match(r.flags[0], /\$2/);
});

test('flags: line with missing price is kept and flagged', () => {
  const lines = [
    { kind: 'sale', item: 'mystery', qty: 2, unit_price: null, amount: null, method: 'cash', source_text: 'sold some things' },
    { kind: 'sale', item: 'eggs', qty: 1, unit_price: 'R65', amount: null, method: 'cash' },
  ];
  const r = computeCashup(lines, {});
  assert.equal(r.line_count, 2);
  assert.equal(r.total_sales, 6500);
  assert.equal(r.flags.length, 1);
  assert.match(r.flags[0], /no price/);
});

test('flags: duplicated lines detected', () => {
  const lines = [
    { kind: 'sale', item: 'bread', qty: 2, unit_price: '22.00', amount: null, method: 'cash' },
    { kind: 'sale', item: 'Bread', qty: 2, unit_price: '22.00', amount: null, method: 'cash' },
    { kind: 'sale', item: 'eggs', qty: 1, unit_price: '65.00', amount: null, method: 'cash' },
  ];
  assert.deepEqual(findDuplicateIndexes(lines), [1]);
  const r = computeCashup(lines, {});
  assert.equal(r.flags.filter(f => f.includes('duplicate')).length, 1);
});

test('unknown kinds and empty input are handled without crashing', () => {
  const r = computeCashup([{ kind: 'nonsense', amount: 'R5' }, 'not a line'], {});
  assert.equal(r.line_count, 0);
  assert.equal(r.total_sales, 0);
  assert.equal(r.expected_cash, 0);
  const empty = computeCashup([], {});
  assert.equal(empty.line_count, 0);
});

test('default currency is ZAR, valid override respected', () => {
  assert.equal(computeCashup([], {}).currency, 'ZAR');
  assert.equal(computeCashup([], { currency: 'USD' }).currency, 'USD');
  assert.equal(computeCashup([], { currency: 'EUR' }).currency, 'ZAR');
});

test('payment splits move money from cash sales to the matching method', () => {
  const lines = [
    { kind: 'sale', item: 'bread', qty: 10, unit_price: 'R20', amount: null, method: 'cash' },
  ];
  const r = computeCashup(lines, {
    opening_float: 0,
    counted_cash: '105',
    payment_splits: [{ method: 'card', amount: 'R95', source_text: 'R95 of the sales came in on card' }],
  });
  assert.equal(r.total_sales, 20000);
  assert.equal(r.sales_by_method.cash, 10500);
  assert.equal(r.sales_by_method.card, 9500);
  assert.equal(r.expected_cash, 10500);
  assert.equal(r.variance, 0);
  assert.deepEqual(r.payment_splits, [
    { method: 'card', amount: 9500, source_text: 'R95 of the sales came in on card' },
  ]);
  assert.equal(r.flags.length, 0);
});

test('multiple payment splits accumulate per method and ignore cash splits', () => {
  const lines = [
    { kind: 'sale', item: 'goods', qty: null, unit_price: null, amount: 'R300', method: 'cash' },
  ];
  const r = computeCashup(lines, {
    payment_splits: [
      { method: 'card', amount: 'R50' },
      { method: 'card', amount: 'R25' },
      { method: 'ecocash', amount: 'R40' },
      { method: 'cash', amount: 'R10' },
    ],
  });
  assert.equal(r.sales_by_method.cash, 30000 - 5000 - 2500 - 4000);
  assert.equal(r.sales_by_method.card, 7500);
  assert.equal(r.sales_by_method.ecocash, 4000);
  assert.equal(r.total_sales, 30000);
  assert.equal(r.expected_cash, 18500);
});

test('payment splits never push cash sales below zero and flag the excess', () => {
  const lines = [
    { kind: 'sale', item: 'goods', amount: 'R50', method: 'cash' },
  ];
  const r = computeCashup(lines, {
    payment_splits: [{ method: 'card', amount: 'R80', source_text: 'R80 came on card' }],
  });
  assert.equal(r.sales_by_method.cash, 0);
  assert.equal(r.sales_by_method.card, 5000);
  assert.equal(r.total_sales, 5000);
  assert.equal(r.expected_cash, 0);
  assert.equal(r.flags.length, 1);
  assert.match(r.flags[0], /Payment splits .* exceed cash sales/);
});

test('summary includes payment splits', () => {
  const r = computeCashup(
    [{ kind: 'sale', item: 'goods', amount: 'R200', method: 'cash' }],
    { payment_splits: [{ method: 'card', amount: 'R95' }] }
  );
  const summary = buildSummary(r);
  assert.match(summary, /\*Payment splits\*/);
  assert.match(summary, /- card: R95\.00/);
});
