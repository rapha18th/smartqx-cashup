// Prompt building, model call (Fireworks, OpenAI-compatible), parsing and
// line validation. The model only extracts; all arithmetic lives in cashup.js.

import { toCents, lineQuantity, VALID_KINDS } from './cashup.js';

export const ENDPOINT = 'https://api.fireworks.ai/inference/v1/chat/completions';
export const DEFAULT_MODEL =
  process.env.CASHUP_MODEL || 'accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast';

const KINDS = [...VALID_KINDS];
const METHODS = ['cash', 'ecocash', 'card', 'transfer', 'account'];

export function buildPrompt(text) {
  const system = `You are a bookkeeping extractor for small traders (tuckshops, spaza shops, market stalls, broiler sellers) in Southern Africa. The user sends their day in their own words, mixing English, isiZulu, chiShona and slang. You extract ledger lines. You NEVER calculate totals; you only extract and classify.

Line kinds: ${KINDS.join(', ')}.
- sale: goods or services sold (including airtime sold).
- expense: a cost paid out (taxi, electricity, rent, airtime for the shop's own phone).
- stock_purchase: goods bought to resell.
- credit_given: customer took goods on account, no money now.
- credit_repaid: customer paid back an old debt.
- cash_in: owner put extra money into the till.
- cash_out: owner took money out of the till.
Payment methods: ${METHODS.join(', ')}.

Output STRICT JSON only:
{"lines":[{"kind":"...","item":"short item name","qty":number or null,"unit_price":"money string or null","amount":"money string or null","method":"cash|ecocash|card|transfer|account","who":"person or shop name or null","note":"optional short note or null","source_text":"the exact words this line came from"}],
 "payment_splits":[{"method":"ecocash|card|transfer|account","amount":"money string","source_text":"the exact words this split came from"}],
 "opening_float":"money or null","counted_cash":"money or null","currency":"ZAR or USD"}

Rules:
- One line per distinct transaction. Do not merge different items.
- If a total amount is stated, put it in "amount" and leave "unit_price" null. If a unit price is stated, put it in "unit_price" and the quantity in "qty".
- Prices may be rand (R) or US dollars ($), possibly with spaces as thousands separators ("R1 245").
- "source_text" must quote the user's own words for that line, so the trader can see why.
- Non-cash takings that are not tied to a specific item line (for example "R95 of the sales came in on card") go in top-level "payment_splits" with method, amount and source_text. Do not create a sale line for them.
- If a credit_given or credit_repaid line names an item but states no price, use the unit price stated for that item elsewhere in the same text, and take qty from the words.
- If nothing matches a field, use null. If the day's text mentions the opening float, the cash counted at the end, or the currency, extract them; otherwise null.

Glossary hints:
- isiZulu: "ngithengise" = I sold, "ngivule ngo" = I opened with, "izinkukhu" = chickens, "amaqanda" = eggs, "ukweleta"/"ngikweleta" = on credit/owe, "ukhokhe" = paid, "ikhokha" = pay, "imali" = money, "imali e till" = cash in the till, "ngikhokhe" = I paid.
- chiShona: "ndatengesa" = I sold, "huku" = chicken, "chikwereti" = debt/on credit, "kuna" = to (a person), "mari" = money, "mubhadharo"/"dzakabhadharwa" = paid, "mari iri muhomwe" = money in the pocket/till, "ndakapa" = I gave/paid.
- Common: "spaza" = corner shop, "float" = opening cash, "R50 airtime" = airtime sold for R50, "tray" = tray of eggs, "crate" = crate of eggs or soft drinks, "bucket" = measure of produce, "bundle" = bundle of vegetables.

Reply with the JSON object and nothing else.`;

  const user = `Cash up this day:\n${text}`;
  return { system, user };
}

function stripFences(s) {
  let t = String(s).trim();
  if (t.startsWith('```')) {
    t = t.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '');
  }
  return t.trim();
}

function cleanString(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}

function cleanMethod(v) {
  const m = cleanString(v);
  if (!m) return 'cash';
  const low = m.toLowerCase();
  return METHODS.includes(low) ? low : 'cash';
}

/** Validate one raw model line. Returns a validated line, or null to drop it. */
export function validateLine(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = cleanString(raw.kind);
  if (!kind || !KINDS.includes(kind)) return null;
  const qty = lineQuantity(raw) ?? (raw.unit_price !== undefined ? 1 : null);
  const line = {
    kind,
    item: cleanString(raw.item) || cleanString(raw.note) || kind,
    qty: qty !== null ? qty : null,
    unit_price: cleanString(raw.unit_price) === null ? null : raw.unit_price,
    amount: cleanString(raw.amount) === null ? null : raw.amount,
    method: cleanMethod(raw.method),
    who: cleanString(raw.who),
    note: cleanString(raw.note),
    source_text: cleanString(raw.source_text) || cleanString(raw.item) || kind,
  };
  return line;
}

function rawMoney(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') return v.trim();
  return null;
}

/** Validate one raw payment split. Returns a validated split, or null to drop it. */
export function validateSplit(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const methodRaw = cleanString(raw.method);
  if (!methodRaw) return null;
  const method = methodRaw.toLowerCase();
  if (!METHODS.includes(method)) return null;
  const amount = rawMoney(raw.amount);
  if (toCents(amount) === null) return null;
  return {
    method,
    amount,
    source_text: cleanString(raw.source_text),
  };
}

/** Parse model output JSON into validated lines plus splits/floats/currency.
 * Never throws: bad JSON or bad lines are dropped and reported. */
export function parseAndValidate(modelOutput) {
  const result = { lines: [], payment_splits: [], dropped: 0, opening_float: null, counted_cash: null, currency: null };
  let data;
  try {
    data = JSON.parse(stripFences(modelOutput));
  } catch {
    return result;
  }
  if (!data || typeof data !== 'object') return result;

  for (const raw of Array.isArray(data.lines) ? data.lines : []) {
    const line = validateLine(raw);
    if (line) result.lines.push(line);
    else result.dropped += 1;
  }
  for (const raw of Array.isArray(data.payment_splits) ? data.payment_splits : []) {
    const split = validateSplit(raw);
    if (split) result.payment_splits.push(split);
  }

  result.opening_float = toCents(data.opening_float);
  result.counted_cash = toCents(data.counted_cash);
  const cur = cleanString(data.currency);
  if (cur === 'USD' || cur === 'ZAR') result.currency = cur;

  return result;
}

function extractUsage(payload) {
  const u = payload && payload.usage;
  if (!u || typeof u !== 'object') {
    return { prompt_tokens: null, completion_tokens: null, reasoning_tokens: null };
  }
  const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const details = u.completion_tokens_details && typeof u.completion_tokens_details === 'object'
    ? u.completion_tokens_details
    : {};
  return {
    prompt_tokens: num(u.prompt_tokens),
    completion_tokens: num(u.completion_tokens),
    reasoning_tokens: num(u.reasoning_tokens) ?? num(details.reasoning_tokens),
  };
}

/** Normalise a speed mode. 'careful' turns reasoning off the table; anything
 * else is 'fast' (the default), which sends reasoning_effort: "none". */
export function resolveMode(mode) {
  const m = String(mode || '').trim().toLowerCase();
  return m === 'careful' ? 'careful' : 'fast';
}

/** Call the Fireworks model and return parsed lines plus metadata. */
export async function extractCashup(text, opts = {}) {
  const apiKey = opts.apiKey || process.env.FIREWORKS_API_KEY;
  const model = opts.model || DEFAULT_MODEL;
  const mode = resolveMode(opts.mode ?? process.env.CASHUP_MODE);
  if (!apiKey) {
    const err = new Error('FIREWORKS_API_KEY is not set');
    err.code = 'NO_API_KEY';
    throw err;
  }
  const { system, user } = buildPrompt(text);
  const fetchImpl = opts.fetchImpl || fetch;
  const requestBody = {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  };
  if (mode === 'fast') requestBody.reasoning_effort = 'none';
  const started = Date.now();
  const res = await fetchImpl(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify(requestBody),
  });
  const latency_ms = Date.now() - started;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    const err = new Error(`Model call failed (${res.status}): ${body.slice(0, 300)}`);
    err.code = 'MODEL_HTTP_' + res.status;
    throw err;
  }
  const payload = await res.json();
  const content = payload && payload.choices && payload.choices[0] && payload.choices[0].message
    && payload.choices[0].message.content;
  const parsed = parseAndValidate(typeof content === 'string' ? content : '');
  const usage = extractUsage(payload);
  return { ...parsed, model, mode, latency_ms, usage, raw: content };
}
