#!/usr/bin/env node
/**
 * DOKU credential probe.
 *
 * Answers "are my Client-Id and Secret Key valid, and for which environment?"
 * without creating a transaction and without printing secrets.
 *
 * It sends a signed GET /orders/v1/status/<synthetic> to both hosts and reads
 * the HTTP code and `error.code` DOKU returns:
 *
 *   404                       signature accepted (the order does not exist)
 *   invalid_signature (400)   Client-Id known here, Secret Key does not match
 *   invalid_client_id (400)   Client-Id not registered in this environment
 *   unauthorized (401)        signature rejected
 *   403                       credential not allowed on this host
 *
 * DOKU answers 400 for both failure modes, so the status code alone cannot
 * separate a wrong secret from a credential issued in the other environment.
 *
 * Usage:  node server/scripts/probe-doku.mjs
 * Reads server/.env (same variables the API uses).
 */
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { signature } from '../lib/doku.js';

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(here, '../.env') });

const HOSTS = {
  sandbox: 'https://api-sandbox.doku.com',
  production: 'https://api.doku.com',
};

const clientId = String(process.env.DOKU_CLIENT_ID || '').trim();
const secretKey = String(process.env.DOKU_SECRET_KEY || '').trim();

function describe(label, value) {
  if (!value) return `${label}: EMPTY`;
  const bits = [`${label}: ${value.length} chars`];
  if (/\s/.test(value)) bits.push('CONTAINS WHITESPACE');
  if (/['"]/.test(value)) bits.push('CONTAINS QUOTES');
  return bits.join(', ');
}

async function probe(baseUrl, invoiceNumber) {
  const target = `/orders/v1/status/${encodeURIComponent(invoiceNumber)}`;
  const requestId = crypto.randomUUID();
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

  const response = await fetch(`${baseUrl}${target}`, {
    method: 'GET',
    headers: {
      'Client-Id': clientId,
      'Request-Id': requestId,
      'Request-Timestamp': timestamp,
      Signature: signature({
        clientId,
        requestId,
        timestamp,
        target,
        digestValue: null,
        secretKey,
      }),
    },
  });

  const text = await response.text();
  let message = text.slice(0, 160);
  let code = null;
  try {
    const data = JSON.parse(text);
    const detail = data.error_messages || data.message || data?.error?.message;
    code = data?.error?.code || null;
    message = Array.isArray(detail) ? detail.join('; ') : detail || message;
  } catch {
    /* keep raw text */
  }
  return { status: response.status, code, message };
}

/**
 * DOKU answers 400 for both failure modes and distinguishes them only by the
 * `error.code` field, so the status alone is not enough to tell a bad secret
 * apart from a credential issued in the other environment.
 */
function verdict({ status, code }) {
  if (status === 404) return 'CREDENTIALS VALID for this environment';
  if (code === 'invalid_client_id') return 'Client-Id NOT registered in this environment';
  if (code === 'invalid_signature') return 'Client-Id accepted here -> Secret Key does not match';
  if (code === 'unauthorized' || status === 401) return 'signature rejected -> Client-Id / Secret Key mismatch';
  if (status === 403) return 'credentials not allowed on this host (wrong environment)';
  return 'unexpected response';
}

/** A 404 means the pair is valid, and so does a rejected signature. */
function accepted({ status, code }) {
  return status === 404 || code === 'invalid_signature';
}

async function main() {
  console.log('DOKU credential probe');
  console.log('---------------------');
  console.log(describe('client id ', clientId));
  console.log(describe('secret key', secretKey));
  console.log(`configured mode: ${process.env.DOKU_MODE || 'sandbox'}`);
  console.log('');

  if (!clientId || !secretKey) {
    console.error('Set DOKU_CLIENT_ID and DOKU_SECRET_KEY in server/.env first.');
    process.exit(1);
  }

  const invoiceNumber = `PROBE${Date.now().toString(36).toUpperCase()}`;
  let winner = null;

  for (const [name, host] of Object.entries(HOSTS)) {
    try {
      const result = await probe(host, invoiceNumber);
      console.log(`${name.padEnd(11)} HTTP ${result.status}  ${verdict(result)}`);
      console.log(`${''.padEnd(11)} -> ${result.message}`);
      if (accepted(result) && !winner) winner = name;
    } catch (error) {
      console.log(`${name.padEnd(11)} request failed: ${error.message}`);
    }
    console.log('');
  }

  console.log('---------------------');
  if (winner) {
    const current = (process.env.DOKU_MODE || 'sandbox').toLowerCase();
    const expected = current === 'production' ? 'production' : 'sandbox';
    if (winner === expected) {
      console.log(`OK: credentials belong to ${winner}, which matches DOKU_MODE=${expected}.`);
    } else {
      console.log(`MISMATCH: credentials belong to ${winner}, but DOKU_MODE=${expected}.`);
      console.log(`Fix: set DOKU_MODE=${winner} (and APP_BASE_URL accordingly).`);
    }
  } else {
    console.log('No environment accepted these credentials.');
    console.log('Check that the Secret Key was copied from the SAME project as the Client-Id:');
    console.log('  DOKU Back Office -> Settings -> API Keys');
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
