// Live smoke test: runs the three samples against the real Fireworks model
// and prints latency and variance for each. Needs FIREWORKS_API_KEY.
// Usage: node scripts/live-check.js   (or: npm run live)

import { extractCashup } from '../src/extract.js';
import { computeCashup } from '../src/cashup.js';
import { buildSummary } from '../src/summary.js';

const SAMPLES = [
  {
    name: 'English tuckshop (ZAR)',
    text: 'Opened with R300 float. Sold 14 loaves bread at R22, 30 eggs R3.50 each, 6 x 2L Coke R32, airtime R150 total.\nPaid R120 for taxi to the wholesaler. Bought 2 crates of eggs R180 cash. Mrs Dube took 2 bread on credit.\nSipho paid back R60 he owed. R95 of the sales came in on card. Counted R715 in the till.',
  },
  {
    name: 'isiZulu broiler seller, Inanda (ZAR)',
    text: 'Ngivule ngo R200. Ngithengise izinkukhu ezi 9 ngo R110 each, amaqanda 2 trays R65 each.\nuThemba ukweleta inkukhu e 1. Ngikhokhe ugesi R150. Mama Zulu ukhokhe R110 ayeyikweleta.\nekugcineni imali e till R1 245.',
  },
  {
    name: 'chiShona market stall, Harare (USD)',
    text: 'Float $20. Ndatengesa matomatisi 12 buckets $3 each, 5 bundles of covo $1 each, 3 x 10kg potatoes $8.\n2 buckets went chikwereti kuna Mai Tendai. Ndakapa $5 kumukomana wekutakura. 2 bucket dzakabhadharwa ne\nEcoCash. Mari iri muhomwe $69.',
  },
];

function fmt(cents, currency) {
  if (cents === null || cents === undefined) return 'not given';
  const sym = currency === 'USD' ? '$' : 'R';
  const abs = Math.abs(Math.round(cents));
  return (cents < 0 ? '-' : '') + sym + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
}

async function main() {
  if (!process.env.FIREWORKS_API_KEY) {
    console.error('FIREWORKS_API_KEY is not set. Put it in the environment (see .env.example).');
    process.exit(1);
  }

  let failures = 0;
  for (const sample of SAMPLES) {
    process.stdout.write(`\n== ${sample.name} ==\n`);
    try {
      const started = Date.now();
      const extracted = await extractCashup(sample.text);
      const totalMs = Date.now() - started;
      const result = computeCashup(extracted.lines, {
        opening_float_cents: extracted.opening_float,
        counted_cash_cents: extracted.counted_cash,
        currency: extracted.currency,
        payment_splits: extracted.payment_splits,
      });

      console.log(`model:        ${extracted.model}`);
      console.log(`model call:   ${extracted.latency_ms} ms (end-to-end ${totalMs} ms)`);
      console.log(`lines:        ${extracted.lines.length} extracted, ${extracted.dropped} dropped`);
      console.log(`total sales:  ${fmt(result.total_sales, result.currency)} (gross takings)`);
      console.log(`expected:     ${fmt(result.expected_cash, result.currency)}`);
      console.log(`counted:      ${fmt(result.counted_cash, result.currency)}`);
      if (result.variance === null) {
        console.log('variance:     not calculable (no counted cash)');
      } else {
        const word = result.variance === 0 ? 'balanced' : result.variance < 0 ? 'SHORT by' : 'OVER by';
        console.log(`variance:     ${word} ${fmt(Math.abs(result.variance), result.currency)}`);
      }
      if (result.flags.length) {
        console.log('flags:');
        for (const f of result.flags) console.log(`  - ${f}`);
      }
      console.log('--- summary ---');
      console.log(buildSummary(result));
    } catch (err) {
      failures += 1;
      console.error(`FAILED: ${err.message}`);
    }
  }
  process.exit(failures > 0 ? 1 : 0);
}

main();
