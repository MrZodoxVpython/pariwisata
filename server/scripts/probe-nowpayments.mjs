#!/usr/bin/env node
/**
 * NOWPayments credential probe.
 *
 * Answers three questions before the integration is trusted in production:
 *   1. is the API key valid?           GET /v1/status
 *   2. is Bitcoin (btc) offered?       GET /v1/currencies
 *   3. is IDR a supported fiat?        GET /v1/min-amount?currency_from=btc&currency_to=idr
 *
 * NOWPayments has no sandbox, so this probe never creates a transaction: it
 * only reads. A real Rp 10.000 invoice is the final check.
 *
 * Usage:  node server/scripts/probe-nowpayments.mjs
 * Reads server/.env (same variables the API uses).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env') });

const baseUrl = (process.env.NOWPAYMENTS_API_BASE || 'https://api.nowpayments.io/v1').replace(/\/$/, '');
const apiKey = String(process.env.NOWPAYMENTS_API_KEY || '').trim();
const ipnSecret = String(process.env.NOWPAYMENTS_IPN_SECRET || '').trim();

function describe(label, value) {
  if (!value) return `${label}: EMPTY`;
  const bits = [`${label}: ${value.length} chars`];
  if (/\s/.test(value)) bits.push('CONTAINS WHITESPACE');
  return bits.join(', ');
}

async function get(pathname) {
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: { 'x-api-key': apiKey, Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* keep raw text */
  }
  return { status: response.status, data, text };
}

async function main() {
  console.log('NOWPayments credential probe');
  console.log('----------------------------');
  console.log(describe('api key   ', apiKey));
  console.log(describe('ipn secret', ipnSecret));
  console.log(`base url: ${baseUrl}`);
  console.log('');

  if (!apiKey) {
    console.error('Set NOWPAYMENTS_API_KEY in server/.env first.');
    process.exit(1);
  }
  if (!ipnSecret) {
    console.warn('WARNING: NOWPAYMENTS_IPN_SECRET is empty — IPN callbacks cannot be verified.');
    console.log('');
  }

  let ok = true;

  const status = await get('/status');
  if (status.status === 200) {
    console.log(`status      HTTP 200  ${status.data?.message || 'API reachable'}`);
  } else {
    ok = false;
    console.log(`status      HTTP ${status.status}  ${status.text.slice(0, 160)}`);
  }

  const currencies = await get('/currencies');
  if (currencies.status === 200) {
    const list = Array.isArray(currencies.data?.currencies) ? currencies.data.currencies : [];
    const hasBtc = list.includes('btc');
    console.log(`currencies  HTTP 200  ${list.length} coins, btc ${hasBtc ? 'available' : 'MISSING'}`);
    if (!hasBtc) ok = false;
  } else {
    ok = false;
    console.log(`currencies  HTTP ${currencies.status}  ${currencies.text.slice(0, 160)}`);
  }

  const min = await get('/min-amount?currency_from=btc&currency_to=idr');
  if (min.status === 200) {
    const amount = Number(min.data?.min_amount);
    console.log(`min amount  HTTP 200  ${Number.isFinite(amount) ? amount : min.text} (btc -> idr)`);
  } else {
    ok = false;
    console.log(`min amount  HTTP ${min.status}  ${min.text.slice(0, 160)}`);
    console.log('            IDR may not be a supported fiat; consider price_currency: usd.');
  }

  console.log('');
  console.log('----------------------------');
  console.log(ok ? 'OK: API key valid and Bitcoin/IDR usable.' : 'FAILED: see the lines above.');
  process.exit(ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
