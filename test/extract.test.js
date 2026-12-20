import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildPrompt, validateLine, parseAndValidate, extractCashup } from '../src/extract.js';
import { lineAmountCents } from '../src/cashup.js';

const CANNED = JSON.stringify({
  lines: [
    { kind: 'sale', item: 'loaves bread', qty: 14, unit_price: 'R22', amount: null, method: 'cash', who: null, note: null, source_text: 'Sold 14 loaves bread at R22' },
    { kind: 'sale', item: 'airtime', qty: null, unit_price: null, amount: 'R150', method: 'cash', who: null, note: null, source_text: 'airtime R150 total' },
    { kind: 'expense', item: 'taxi', qty: null, unit_price: null, amount: 'R120', method: 'cash', who: null, note: 'to the wholesaler', source_text: 'Paid R120 for taxi to the wholesaler' },
    { kind: 'stock_purchase', item: 'crates of eggs', qty: 2, unit_price: null, amount: 'R180', method: 'cash', who: null, note: null, source_text: 'Bought 2 crates of eggs R180 cash' },
    { kind: 'credit_given', item: 'bread', qty: 2, unit_price: 'R22', amount: null, method: 'account', who: 'Mrs Dube', note: null, source_text: 'Mrs Dube took 2 bread on credit' },
    { kind: 'credit_repaid', item: 'old debt', qty: null, unit_price: null, amount: 'R60', method: 'cash', who: 'Sipho', note: null, source_text: 'Sipho paid back R60 he owed' },
    { kind: 'cash_in', item: 'top up', qty: null, unit_price: null, amount: 'R50', method: 'cash', who: null, note: null, source_text: 'Added R50 to the till' },
    { kind: 'cash_out', item: 'lunch', qty: null, unit_price: null, amount: 'R25', method: 'cash', who: null, note: null, source_text: 'Took R25 for lunch' },
    { kind: 'sale', item: 'coke', qty: 6, unit_price: 'R32', amount: null, method: 'card', who: null, note: null, source_text: '6 x 2L Coke R32' },
  ],
  opening_float: 'R300',
  counted_cash: 'R1 046',
  currency: 'ZAR',
});

test('buildPrompt includes the glossary hints and the schema', () => {
  const { system, user } = buildPrompt('Sold 2 bread');
  assert.match(system, /ngithengise/);
  assert.match(system, /izinkukhu/);
  assert.match(system, /ukweleta/);
  assert.match(system, /chikwereti/);
  assert.match(system, /huku/);
  assert.match(system, /mari/);
  assert.match(system, /spaza/);
  assert.match(system, /float/);
  assert.match(system, /R50 airtime/);
  assert.match(system, /sale/);
  assert.match(system, /credit_repaid/);
  assert.match(system, /source_text/);
  assert.match(system, /json_object|STRICT JSON/);
  assert.match(system, /payment_splits/);
  assert.match(system, /credit_given or credit_repaid line names an item but states no price/);
  assert.match(user, /Sold 2 bread/);
});

test('parseAndValidate parses canned model JSON into validated lines', () => {
  const r = parseAndValidate(CANNED);
  assert.equal(r.dropped, 0);
  assert.equal(r.lines.length, 9);
  assert.equal(r.opening_float, 30000);
  assert.equal(r.counted_cash, 104600);
  assert.equal(r.currency, 'ZAR');

  const bread = r.lines[0];
  assert.equal(bread.kind, 'sale');
  assert.equal(bread.item, 'loaves bread');
  assert.equal(bread.qty, 14);
  assert.equal(bread.method, 'cash');
  assert.equal(bread.source_text, 'Sold 14 loaves bread at R22');

  const credit = r.lines[4];
  assert.equal(credit.kind, 'credit_given');
  assert.equal(credit.who, 'Mrs Dube');
  assert.equal(credit.method, 'account');
});

test('parseAndValidate parses JSON wrapped in code fences', () => {
  const fenced = '```json\n' + CANNED + '\n```';
  const r = parseAndValidate(fenced);
  assert.equal(r.lines.length, 9);
  assert.equal(r.counted_cash, 104600);
});

test('bad lines are dropped, never crash', () => {
  const input = JSON.stringify({
    lines: [
      { kind: 'gambling', item: 'nope', amount: 'R10' },
      { kind: 'sale', item: 'ok', amount: 'R10', method: 'cash' },
      'a string, not an object',
      null,
      { kind: 'sale' }, // no price, but valid kind: kept and flagged downstream
    ],
  });
  const r = parseAndValidate(input);
  assert.equal(r.lines.length, 2);
  assert.equal(r.dropped, 3);
  assert.equal(r.lines[0].item, 'ok');
  assert.equal(r.lines[1].item, 'sale'); // falls back to kind as the label
  assert.equal(r.lines[1].amount, null);
});

test('unknown method is normalised, missing method defaults to cash', () => {
  assert.equal(validateLine({ kind: 'sale', item: 'x', amount: 'R5', method: 'mpesa' }).method, 'cash');
  assert.equal(validateLine({ kind: 'sale', item: 'x', amount: 'R5' }).method, 'cash');
  assert.equal(validateLine({ kind: 'sale', item: 'x', amount: 'R5', method: 'EcoCash' }).method, 'ecocash');
});

test('validateLine keeps source_text and quotes words verbatim', () => {
  const line = validateLine({ kind: 'expense', item: 'ugesi', amount: 'R150', source_text: 'Ngikhokhe ugesi R150' });
  assert.equal(line.source_text, 'Ngikhokhe ugesi R150');
  assert.equal(line.item, 'ugesi');
});

test('invalid JSON returns an empty result without throwing', () => {
  const r = parseAndValidate('this is not json at all');
  assert.deepEqual(r, { lines: [], payment_splits: [], dropped: 0, opening_float: null, counted_cash: null, currency: null });
  const r2 = parseAndValidate('{"lines": "not-an-array"}');
  assert.equal(r2.lines.length, 0);
  assert.equal(r2.dropped, 0);
});

test('currency is only ZAR or USD; anything else is ignored', () => {
  const mk = cur => JSON.stringify({ lines: [], currency: cur });
  assert.equal(parseAndValidate(mk('USD')).currency, 'USD');
  assert.equal(parseAndValidate(mk('ZAR')).currency, 'ZAR');
  assert.equal(parseAndValidate(mk('rand')).currency, null);
  assert.equal(parseAndValidate(mk(null)).currency, null);
});

test('money strings with spaces and mixed formats survive extraction', () => {
  const r = parseAndValidate(JSON.stringify({
    lines: [{ kind: 'sale', item: 'inkukhu', qty: 9, unit_price: 'R110', amount: null, method: 'cash', source_text: 'izinkukhu ezi 9 ngo R110 each' }],
    opening_float: 'R200',
    counted_cash: 'R1 245',
  }));
  assert.equal(r.lines[0].qty, 9);
  assert.equal(r.opening_float, 20000);
  assert.equal(r.counted_cash, 124500);
});

test('parseAndValidate keeps valid payment splits and drops bad ones', () => {
  const r = parseAndValidate(JSON.stringify({
    lines: [{ kind: 'sale', item: 'bread', qty: 1, unit_price: 'R22', method: 'cash' }],
    payment_splits: [
      { method: 'Card', amount: 'R95', source_text: 'R95 of the sales came in on card' },
      { method: 'ecocash', amount: 30, source_text: 'R30 came by ecocash' },
      { method: 'bitcoin', amount: 'R10', source_text: 'bad method' },
      { method: 'card', amount: 'free', source_text: 'bad amount' },
      null,
    ],
  }));
  assert.equal(r.payment_splits.length, 2);
  assert.deepEqual(r.payment_splits[0], {
    method: 'card',
    amount: 'R95',
    source_text: 'R95 of the sales came in on card',
  });
  assert.equal(r.payment_splits[1].method, 'ecocash');
  assert.equal(r.payment_splits[1].amount, 30);
});

test('credit lines without a stated price reuse the item unit price from elsewhere (canned JSON)', () => {
  const canned = JSON.stringify({
    lines: [
      { kind: 'sale', item: 'bread', qty: 14, unit_price: 'R22', amount: null, method: 'cash', source_text: 'Sold 14 loaves bread at R22' },
      { kind: 'credit_given', item: 'bread', qty: 2, unit_price: 'R22', amount: null, method: 'account', who: 'Mrs Dube', source_text: 'Mrs Dube took 2 bread on credit' },
      { kind: 'credit_repaid', item: 'bread', qty: 1, unit_price: 'R22', amount: null, method: 'cash', who: 'Sipho', source_text: 'Sipho paid back 1 bread he owed' },
    ],
  });
  const r = parseAndValidate(canned);
  assert.equal(r.lines.length, 3);
  const creditGiven = r.lines[1];
  assert.equal(creditGiven.kind, 'credit_given');
  assert.equal(creditGiven.unit_price, 'R22');
  assert.equal(creditGiven.amount, null);
  assert.equal(lineAmountCents(creditGiven), 4400);
  const creditRepaid = r.lines[2];
  assert.equal(creditRepaid.kind, 'credit_repaid');
  assert.equal(creditRepaid.unit_price, 'R22');
  assert.equal(lineAmountCents(creditRepaid), 2200);
});

function fakeFetch(captured) {
  return async (url, init) => {
    captured.url = url;
    captured.body = JSON.parse(init.body);
    return {
      ok: true,
      json: async () => ({
        choices: [{ message: { content: CANNED } }],
        usage: { prompt_tokens: 210, completion_tokens: 84, completion_tokens_details: { reasoning_tokens: 0 } },
      }),
    };
  };
}

test('fast mode is default and sends reasoning_effort none with usage returned', async () => {
  const prev = process.env.CASHUP_MODE;
  delete process.env.CASHUP_MODE;
  try {
    const captured = {};
    const r = await extractCashup('Sold 2 bread', { apiKey: 'test-key', fetchImpl: fakeFetch(captured) });
    assert.equal(r.mode, 'fast');
    assert.equal(captured.body.reasoning_effort, 'none');
    assert.deepEqual(r.usage, { prompt_tokens: 210, completion_tokens: 84, reasoning_tokens: 0 });
    assert.equal(r.lines.length, 9);
  } finally {
    if (prev === undefined) delete process.env.CASHUP_MODE;
    else process.env.CASHUP_MODE = prev;
  }
});

test('careful mode omits reasoning_effort', async () => {
  const captured = {};
  const r = await extractCashup('Sold 2 bread', { apiKey: 'test-key', mode: 'careful', fetchImpl: fakeFetch(captured) });
  assert.equal(r.mode, 'careful');
  assert.equal(Object.prototype.hasOwnProperty.call(captured.body, 'reasoning_effort'), false);
  assert.equal(captured.body.model, r.model);
});

test('CASHUP_MODE sets the default mode', async () => {
  const prev = process.env.CASHUP_MODE;
  process.env.CASHUP_MODE = 'careful';
  try {
    const captured = {};
    const r = await extractCashup('Sold 2 bread', { apiKey: 'test-key', fetchImpl: fakeFetch(captured) });
    assert.equal(r.mode, 'careful');
    assert.equal(Object.prototype.hasOwnProperty.call(captured.body, 'reasoning_effort'), false);
  } finally {
    if (prev === undefined) delete process.env.CASHUP_MODE;
    else process.env.CASHUP_MODE = prev;
  }
});
