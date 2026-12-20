// Pure cash-up math. All money is integer cents. No model, no network, no I/O.

const CURRENCIES = new Set(['ZAR', 'USD']);

/** Parse a money value into integer cents. Accepts numbers and strings like
 * "3.5", "R3.50", "$1 245", "R1 245,50", "12.00". Returns null if unusable. */
export function toCents(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return null;
    return Math.round(value * 100);
  }
  if (typeof value !== 'string') return null;
  let s = value.trim();
  if (s === '') return null;
  s = s.replace(/[Rr$ZAR zarusdUSD,]/g, m => (/[Rr$]/.test(m) ? '' : m)).replace(/\s+/g, '');
  if (s === '' || s === '-') return null;
  const m = s.match(/^(\d+)(?:[.,](\d{1,2}))?(?:[.,](\d{2}))?$/);
  if (!m) {
    const n = Number(s);
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 100);
    return null;
  }
  let cents;
  if (m[3]) {
    cents = Number(m[1]) * 100 + Number(m[2]) * 10 + Number(m[3]);
  } else if (m[2]) {
    cents = Number(m[1]) * 100 + Number(m[2].padEnd(2, '0'));
  } else {
    cents = Number(m[1]) * 100;
  }
  return cents;
}

/** Format integer cents as a currency string, e.g. "R 12.50". */
export function formatMoney(cents, currency = 'ZAR') {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '-';
  const sym = currency === 'USD' ? '$' : 'R';
  const neg = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${neg}${sym}${whole}.${frac}`;
}

const VALID_KINDS = new Set([
  'sale',
  'expense',
  'stock_purchase',
  'credit_given',
  'credit_repaid',
  'cash_in',
  'cash_out',
]);
export { VALID_KINDS };

/** Best-effort amount for a line, in cents, following the rule:
 * explicit amount wins; else qty * unit_price. Returns null if no price. */
export function lineAmountCents(line) {
  const amount = toCents(line && line.amount);
  if (amount !== null) return amount;
  const qty = lineQuantity(line);
  const unit = toCents(line && line.unit_price);
  if (unit !== null && qty !== null) return qty * unit;
  if (unit !== null) return unit;
  return null;
}

/** Line quantity as a number, defaulting to 1 when absent but priced. */
export function lineQuantity(line) {
  if (!line) return null;
  if (typeof line.qty === 'number' && Number.isFinite(line.qty) && line.qty > 0) return line.qty;
  if (typeof line.qty === 'string') {
    const n = Number(line.qty.trim().replace(',', '.'));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
}

/** A line counts toward cash-in-till when it was paid cash, or when no
 * method was recorded (most till transactions in a tuckshop are cash). */
function isCash(line) {
  const method = (line && line.method || '').toLowerCase();
  return method === '' || method === 'cash';
}

/** Detect duplicated lines: same kind, item, qty, unit price, amount, method. */
export function findDuplicateIndexes(lines) {
  const seen = new Map();
  const dupes = [];
  (lines || []).forEach((line, i) => {
    const key = JSON.stringify([
      line.kind,
      typeof line.item === 'string' ? line.item.toLowerCase().trim() : line.item,
      lineQuantity(line),
      toCents(line.unit_price),
      toCents(line.amount),
      (line.method || '').toLowerCase(),
    ]);
    if (seen.has(key)) dupes.push(i);
    else seen.set(key, i);
  });
  return dupes;
}

function asCentsOption(value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

const METHOD_KEYS = new Set(['cash', 'ecocash', 'card', 'transfer', 'account']);

function cleanSplits(rawSplits) {
  const splits = [];
  for (const raw of Array.isArray(rawSplits) ? rawSplits : []) {
    if (!raw || typeof raw !== 'object') continue;
    const method = String(raw.method || '').trim().toLowerCase();
    if (!METHOD_KEYS.has(method)) continue;
    const amount = toCents(raw.amount);
    if (amount === null) continue;
    const source = typeof raw.source_text === 'string' ? raw.source_text.trim() : '';
    splits.push({ method, amount, source_text: source === '' ? null : source });
  }
  return splits;
}

/** Compute the full cash-up from validated lines plus optional
 * opening float and counted cash (money strings or major-unit numbers via
 * opening_float/counted_cash, or integer cents via opening_float_cents/
 * counted_cash_cents). Pure: no mutation, no side effects, never throws. */
export function computeCashup(lines, options = {}) {
  const safeLines = Array.isArray(lines) ? lines.filter(l => l && VALID_KINDS.has(l.kind)) : [];

  const openingFloat = options.opening_float_cents !== undefined
    ? (asCentsOption(options.opening_float_cents) ?? 0)
    : (toCents(options.opening_float) ?? 0);
  const counted = options.counted_cash_cents !== undefined
    ? asCentsOption(options.counted_cash_cents)
    : toCents(options.counted_cash);
  const currency = CURRENCIES.has(options.currency) ? options.currency : 'ZAR';

  const byKind = { cash: 0, ecocash: 0, card: 0, transfer: 0, account: 0, unknown: 0 };
  const totals = {
    sales: 0,
    expenses: 0,
    stock_purchases: 0,
    credit_given: 0,
    credit_repaid: 0,
    cash_in: 0,
    cash_out: 0,
  };
  const salesByMethod = { cash: 0, ecocash: 0, card: 0, transfer: 0, account: 0 };
  const items = new Map();

  for (const line of safeLines) {
    const amount = lineAmountCents(line);
    if (amount === null) continue;
    const method = ((line.method || '').toLowerCase() || 'cash');
    const methodKey = byKind[method] !== undefined ? method : 'unknown';
    switch (line.kind) {
      case 'sale':
        totals.sales += amount;
        salesByMethod[methodKey] = (salesByMethod[methodKey] || 0) + amount;
        byKind[methodKey] += amount;
        {
          const name = (line.item || 'item').toString().trim();
          items.set(name, (items.get(name) || 0) + amount);
        }
        break;
      case 'expense':
        totals.expenses += amount;
        break;
      case 'stock_purchase':
        totals.stock_purchases += amount;
        break;
      case 'credit_given':
        totals.credit_given += amount;
        break;
      case 'credit_repaid':
        totals.credit_repaid += amount;
        break;
      case 'cash_in':
        totals.cash_in += amount;
        break;
      case 'cash_out':
        totals.cash_out += amount;
        break;
    }
  }

  const paymentSplits = cleanSplits(options.payment_splits);
  const cashSalesBeforeSplits = salesByMethod.cash || 0;
  let remainingCashSales = cashSalesBeforeSplits;
  const splitsByMethod = new Map();
  let requestedSplits = 0;
  for (const split of paymentSplits) {
    if (split.method === 'cash') continue;
    splitsByMethod.set(split.method, (splitsByMethod.get(split.method) || 0) + split.amount);
    requestedSplits += split.amount;
  }
  for (const [method, sum] of splitsByMethod) {
    const moved = Math.min(sum, remainingCashSales);
    if (moved > 0) {
      remainingCashSales -= moved;
      salesByMethod[method] += moved;
    }
  }
  salesByMethod.cash = remainingCashSales;

  const cashSales = salesByMethod.cash || 0;
  const cashRepaid = safeLines
    .filter(l => l.kind === 'credit_repaid' && isCash(l))
    .reduce((sum, l) => sum + (lineAmountCents(l) || 0), 0);
  const cashExpenses = safeLines
    .filter(l => l.kind === 'expense' && isCash(l))
    .reduce((sum, l) => sum + (lineAmountCents(l) || 0), 0);
  const cashStock = safeLines
    .filter(l => l.kind === 'stock_purchase' && isCash(l))
    .reduce((sum, l) => sum + (lineAmountCents(l) || 0), 0);

  const expectedCash =
    openingFloat + cashSales + cashRepaid + totals.cash_in - cashExpenses - cashStock - totals.cash_out;

  const variance = counted === null ? null : counted - expectedCash;

  const topItems = [...items.entries()]
    .map(([item, amount]) => ({ item, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3);

  const flags = [];
  const varianceLimit = currency === 'USD' ? 200 : 2000; // $2 or R20
  if (variance !== null && Math.abs(variance) > varianceLimit) {
    const word = variance < 0 ? 'short' : 'over';
    flags.push(`Variance ${formatMoney(Math.abs(variance), currency)} ${word} (beyond ${currency === 'USD' ? '$2' : 'R20'})`);
  }
  if (requestedSplits > cashSalesBeforeSplits) {
    flags.push(`Payment splits ${formatMoney(requestedSplits, currency)} exceed cash sales by ${formatMoney(requestedSplits - cashSalesBeforeSplits, currency)}`);
  }
  safeLines.forEach((line, i) => {
    if (lineAmountCents(line) === null) flags.push(`Line ${i + 1} has no price: "${line.source_text || line.item || line.kind}"`);
  });
  for (const i of findDuplicateIndexes(safeLines)) {
    flags.push(`Line ${i + 1} looks like a duplicate: "${safeLines[i].source_text || safeLines[i].item || safeLines[i].kind}"`);
  }

  return {
    currency,
    opening_float: openingFloat,
    counted_cash: counted,
    line_count: safeLines.length,
    sales_by_method: salesByMethod,
    payment_splits: paymentSplits,
    total_sales: totals.sales,
    total_expenses: totals.expenses,
    total_stock_purchases: totals.stock_purchases,
    total_credit_given: totals.credit_given,
    total_credit_repaid: totals.credit_repaid,
    total_cash_in: totals.cash_in,
    total_cash_out: totals.cash_out,
    expected_cash: expectedCash,
    variance,
    gross_takings: totals.sales,
    top_items: topItems,
    flags,
  };
}
