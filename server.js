// Smart-Qx Cashup server. Built-in http only, zero npm dependencies.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { extractCashup } from './src/extract.js';
import { computeCashup, lineAmountCents, toCents } from './src/cashup.js';
import { buildSummary } from './src/summary.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const buf = Buffer.isBuffer(body)
    ? body
    : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length });
  res.end(buf);
}

async function readBody(req, limit = 200 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function decorateLines(lines) {
  return (lines || []).map(line => ({
    ...line,
    unit_price_cents: toCents(line && line.unit_price),
    amount_cents: lineAmountCents(line),
  }));
}

async function handleCashup(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch {
    return send(res, 400, { error: 'invalid JSON body' });
  }
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) return send(res, 400, { error: 'text is required' });
  if (text.length > 10000) return send(res, 400, { error: 'text too long' });

  let extracted;
  try {
    extracted = await extractCashup(text, {
      apiKey: process.env.FIREWORKS_API_KEY,
      model: process.env.CASHUP_MODEL,
      mode: typeof body.mode === 'string' && body.mode.trim() !== '' ? body.mode.trim() : undefined,
    });
  } catch (err) {
    if (err.code === 'NO_API_KEY') {
      return send(res, 500, { error: 'FIREWORKS_API_KEY is not set on the server' });
    }
    return send(res, 502, { error: 'model call failed', detail: String(err.message || err) });
  }

  const moneyOptions = {
    currency: body.currency ?? extracted.currency,
    payment_splits: extracted.payment_splits,
  };
  if (body.opening_float !== undefined && body.opening_float !== null) {
    moneyOptions.opening_float = body.opening_float;
  } else {
    moneyOptions.opening_float_cents = extracted.opening_float;
  }
  if (body.counted_cash !== undefined && body.counted_cash !== null) {
    moneyOptions.counted_cash = body.counted_cash;
  } else {
    moneyOptions.counted_cash_cents = extracted.counted_cash;
  }
  const result = computeCashup(extracted.lines, moneyOptions);

  return send(res, 200, {
    ...result,
    lines: decorateLines(extracted.lines),
    dropped_lines: extracted.dropped,
    summary: buildSummary(result),
    model: extracted.model,
    mode: extracted.mode,
    latency_ms: extracted.latency_ms,
    usage: extracted.usage,
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      const html = await readFile(path.join(__dirname, 'public', 'index.html'));
      return send(res, 200, html, 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res, 200, {
        ok: true,
        model_configured: Boolean(process.env.CASHUP_MODEL),
        api_key_configured: Boolean(process.env.FIREWORKS_API_KEY),
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/cashup') {
      return await handleCashup(req, res);
    }
    return send(res, 404, { error: 'not found' });
  } catch (err) {
    return send(res, 500, { error: 'server error', detail: String(err && err.message) });
  }
});

if (process.env.NODE_ENV !== 'test') {
  server.listen(PORT, () => {
    console.log(`Smart-Qx Cashup listening on http://localhost:${PORT}`);
  });
}

export default server;
