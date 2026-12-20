# Smart-Qx Cashup

Smart-Qx Cashup is a WhatsApp-style bookkeeping assistant for small traders in Southern Africa:
tuckshops, spaza shops, market stalls and broiler sellers.

## The problem

At closing time a trader has to "cash up": add up the day's sales, money paid out, stock bought and
credit given, then compare with the cash in the till. Most do it on paper, or skip it and never know
where the money went. A day's takings can leak away one unrecorded R20 at a time.

## What it does

The trader types (or pastes a voice-note transcript of) their day in their own words, mixing English,
isiZulu, chiShona and slang, with prices in rand (R) or US dollars ($). In about two seconds Cashup
returns a clean cash-up:

- every line classified (sale, expense, stock purchase, credit given or repaid, cash in or out),
  with the exact words it came from, so the trader can see why;
- totals per payment method (cash, EcoCash, card, transfer, account), including payment splits
  such as "R95 of the sales came in on card" that are moved from cash into the matching method;
- expected cash in the till, from the opening float;
- the shortfall or surplus against the cash actually counted;
- flags for anything that needs a second look (big variance, missing prices, duplicated lines);
- a WhatsApp-ready summary with one tap to copy.

## How it works

The model extracts; the code calculates. The model never does arithmetic.

```
trader's words ──> src/extract.js ──> Fireworks model (JSON out) ──> validated lines
                        │                                              │
                        │ prompt with isiZulu / chiShona              │  {kind, item, qty,
                        │ glossary hints                              │   unit_price, amount,
                        │                                             │   method, who, source_text}
                        ▼                                             ▼
                 src/cashup.js  <────────────────────────────  line validation
                 integer-cent maths, never the model's:
                 sales by method, expected cash = opening_float + cash sales
                   + credit repaid (cash) + cash in - cash expenses
                   - cash stock purchases - cash out
                 variance = counted - expected, flags, top items
                        │
                        ▼
                 src/summary.js ──> WhatsApp-ready text
                        │
                        ▼
                 server.js  (GET / and /api/health, POST /api/cashup)
```

- All totals are computed in JavaScript from the extracted lines, in integer cents. The model's
  numbers are only ever prices and quantities as stated by the trader, never sums.
- Bad model output is dropped or flagged, never trusted and never crashes the request.
- Zero npm dependencies: Node.js built-ins only (`http`, `fetch`, `node:test`).

## Fireworks Nexus

Smart-Qx was built with OpenCode on Nexus Auto. At runtime it calls Fireworks Ultra-fast open
models through the OpenAI-compatible chat completions endpoint at
`https://api.fireworks.ai/inference/v1/chat/completions`, with
`response_format: {"type":"json_object"}` and temperature 0 for stable extraction.

Default model: `accounts/fireworks/routers/deepseek-v4p1-flash-1214-ultrafast`
(override with `CASHUP_MODEL`).

Speed modes: **Fast** (default) sends `reasoning_effort: "none"` for low latency. **Careful**
omits `reasoning_effort` and lets the model reason before answering. Pick the mode with the
Fast / Careful toggle next to Cash up, send `mode` in the `/api/cashup` body, or set
`CASHUP_MODE=careful` (or `fast`) as the server default. The API result includes
`usage: {prompt_tokens, completion_tokens, reasoning_tokens}`.

## Run it

Requires Node.js 22+.

```bash
# set your key (no .env file is shipped; see .env.example)
export FIREWORKS_API_KEY=...        # Windows: set FIREWORKS_API_KEY=...

npm start          # serves http://localhost:8787
npm test           # unit tests: money maths, payment splits, speed modes, line validation (no network)
npm run live       # runs the three samples against the live model
```

No `npm install` step: there are no dependencies.

## Try it

Open http://localhost:8787, click one of the three sample buttons (English tuckshop, isiZulu/English
broiler seller in Inanda, chiShona/English market stall in Harare), then press "Cash up" or Ctrl+Enter.

## Licence

MIT. See `LICENSE`.
