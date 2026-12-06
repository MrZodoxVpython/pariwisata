#!/usr/bin/env node
/**
 * Duitku credential probe.
 *
 * Answers "which environment do my merchant code + API key belong to?" without
 * creating transactions and without printing secrets.
 *
 * It calls POST /transactionStatus with a synthetic order id at both the
 * sandbox and production hosts and reports the HTTP code Duitku returns:
 *
 *   200          credentials accepted (order simply does not exist)
 *   401          signature wrong -> API key does not match this merchant code
 *   404          merchant code unknown on this host
 *
 * Usage:  node server/scripts/probe-duitku.mjs
 * Reads server/.env (same variables the API uses).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env') });

const HOSTS = {
  sandbox: 'https://sandbox.duitku.com/webapi/api/merchant',
  production: 'https://passport.duitku.com/webapi/api/merchant',
};

const merchantCode = String(process.env.DUITKU_MERCHANT_CODE || '').trim();
const apiKey = String(process.env.DUITKU_API_KEY || '').trim();

function describe(label, value) {
  if (!value) return `${label}: EMPTY`;
  const bits = [`${label}: ${value.length} chars`];
  if (/\s/.test(value)) bits.push('CONTAINS WHITESPACE');
  if (/['"]/.test(value)) bits.push('CONTAINS QUOTES');
  if (/[^A-Za-z0-9]/.test(value)) bits.push('HAS NON-ALPHANUMERIC CHARS');
  return bits.join(', ');
}

async function probe(host, orderId) {
  const signature = crypto
    .createHmac('sha256', apiKey)
    .update(`${merchantCode}${orderId}`)
    .digest('hex');

  const response = await fetch(`${host}/transactionStatus`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ merchantCode, merchantOrderId: orderId, signature }),
  });

  const text = await response.text();
  let message = text.slice(0, 120);
  try {
    const data = JSON.parse(text);
    message = data.statusMessage || data.Message || data.message || message;
  } catch {
    /* keep raw text */
  }
  return { status: response.status, message };
}

function verdict({ status }) {
  if (status === 200) return 'CREDENTIALS VALID for this environment';
  if (status === 401) return 'API key does not match this merchant code';
  if (status === 404) return 'merchant code not found in this environment';
  return 'unexpected response';
}

async function main() {
  console.log('Duitku credential probe');
  console.log('-----------------------');
  console.log(describe('merchant code', merchantCode));
  console.log(describe('api key      ', apiKey));
  console.log(`configured mode: ${process.env.DUITKU_MODE || 'sandbox'}`);
  console.log('');

  if (!merchantCode || !apiKey) {
    console.error('Set DUITKU_MERCHANT_CODE and DUITKU_API_KEY in server/.env first.');
    process.exit(1);
  }

  const orderId = `PROBE${Date.now().toString(36).toUpperCase()}`;
  let winner = null;

  for (const [name, host] of Object.entries(HOSTS)) {
    try {
      const result = await probe(host, orderId);
      console.log(`${name.padEnd(11)} HTTP ${result.status}  ${verdict(result)}`);
      console.log(`${''.padEnd(11)} -> ${result.message}`);
      if (result.status === 200 && !winner) winner = name;
    } catch (error) {
      console.log(`${name.padEnd(11)} request failed: ${error.message}`);
    }
    console.log('');
  }

  console.log('-----------------------');
  if (winner) {
    const current = (process.env.DUITKU_MODE || 'sandbox').toLowerCase();
    const expected = current === 'production' ? 'production' : 'sandbox';
    if (winner === expected) {
      console.log(`OK: credentials belong to ${winner}, which matches DUITKU_MODE=${expected}.`);
    } else {
      console.log(`MISMATCH: credentials belong to ${winner}, but DUITKU_MODE=${expected}.`);
      console.log(`Fix: set DUITKU_MODE=${winner} (and APP_BASE_URL accordingly).`);
    }
  } else {
    console.log('No environment accepted these credentials.');
    console.log('Check that the API key was copied from the SAME project as the merchant code,');
    console.log('using Edit project -> view API key (password required) in the matching dashboard:');
    console.log('  sandbox    -> https://sandbox.duitku.com/merchant/Project');
    console.log('  production -> https://passport.duitku.com/merchant/Project');
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
