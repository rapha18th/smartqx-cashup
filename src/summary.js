// WhatsApp-ready plain-text summary. Asterisks for bold, short lines, no emoji.

import { formatMoney } from './cashup.js';

/** Render the cash-up as a WhatsApp message. */
export function buildSummary(result) {
  const cur = result.currency || 'ZAR';
  const m = cents => formatMoney(cents, cur);
  const out = [];

  out.push('*Smart-Qx Cashup*');
  out.push('');

  const byMethod = result.sales_by_method || {};
  out.push(`*Total sales:* ${m(result.total_sales)}`);
  const methodParts = [];
  for (const method of ['cash', 'ecocash', 'card', 'transfer', 'account']) {
    if (byMethod[method]) methodParts.push(`${method} ${m(byMethod[method])}`);
  }
  if (methodParts.length > 1) out.push(methodParts.join(' | '));

  const splits = result.payment_splits || [];
  if (splits.length) {
    out.push('*Payment splits*');
    for (const s of splits) out.push(`- ${s.method}: ${m(s.amount)}`);
  }

  if (result.total_stock_purchases) out.push(`*Stock bought:* ${m(result.total_stock_purchases)}`);
  if (result.total_expenses) out.push(`*Expenses:* ${m(result.total_expenses)}`);
  if (result.total_credit_given) out.push(`*Credit given:* ${m(result.total_credit_given)}`);
  if (result.total_credit_repaid) out.push(`*Credit repaid:* ${m(result.total_credit_repaid)}`);
  if (result.total_cash_in) out.push(`*Cash added:* ${m(result.total_cash_in)}`);
  if (result.total_cash_out) out.push(`*Cash taken:* ${m(result.total_cash_out)}`);
  out.push('');

  const top = (result.top_items || []).slice(0, 3).filter(t => t.amount > 0);
  if (top.length) {
    out.push('*Top items*');
    for (const t of top) out.push(`- ${t.item}: ${m(t.amount)}`);
    out.push('');
  }

  out.push(`*Expected cash in till:* ${m(result.expected_cash)}`);
  if (result.counted_cash === null || result.counted_cash === undefined) {
    out.push('*Counted cash:* not given');
  } else {
    out.push(`*Counted cash:* ${m(result.counted_cash)}`);
    const v = result.variance;
    if (v === 0) out.push('*Balanced.* Till matches.');
    else if (v < 0) out.push(`*Short by ${m(-v)}.* Check for missed sales, change given, or money taken.`);
    else out.push(`*Over by ${m(v)}.* Maybe unrecorded sales or money added.`);
  }
  out.push('');

  const flags = result.flags || [];
  if (flags.length) {
    out.push('*Check these*');
    for (const f of flags) out.push(`- ${f}`);
    out.push('');
  }

  out.push('Made with Smart-Qx');
  return out.join('\n');
}
