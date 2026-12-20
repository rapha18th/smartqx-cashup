import test from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
const { decorateLines } = await import('../server.js');

test('decorateLines adds unit_price_cents and amount_cents to returned lines', () => {
  const lines = [
    { kind: 'sale', item: 'bread', qty: 14, unit_price: 'R22', amount: null, method: 'cash' },
    { kind: 'sale', item: 'airtime', qty: null, unit_price: null, amount: 'R150', method: 'cash' },
    { kind: 'sale', item: 'coke', qty: 6, unit_price: 32, amount: null, method: 'card' },
    { kind: 'credit_given', item: 'bread', qty: 2, unit_price: '22.00', amount: null, method: 'account' },
    { kind: 'credit_repaid', item: 'credit_repaid', qty: null, unit_price: null, amount: 'R60', method: 'cash', who: 'Sipho' },
    { kind: 'sale', item: 'mystery', qty: 2, unit_price: null, amount: null, method: 'cash' },
  ];

  const out = decorateLines(lines);

  assert.equal(out[0].unit_price_cents, 2200);
  assert.equal(out[0].amount_cents, 30800);
  assert.equal(out[1].unit_price_cents, null);
  assert.equal(out[1].amount_cents, 15000);
  assert.equal(out[2].unit_price_cents, 3200);
  assert.equal(out[2].amount_cents, 19200);
  assert.equal(out[3].unit_price_cents, 2200);
  assert.equal(out[3].amount_cents, 4400);
  assert.equal(out[4].amount_cents, 6000);
  assert.equal(out[5].unit_price_cents, null);
  assert.equal(out[5].amount_cents, null);
  assert.equal(out[4].item, 'credit_repaid');
  assert.equal(out.length, lines.length);
});
