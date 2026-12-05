import assert from 'node:assert/strict';
import { resolvePlaceId } from '../lib/googleReviews.js';

// resolvePlaceId must surface a clear error when Google rejects the key.
const realFetch = global.fetch;
global.fetch = async () => new Response('{"error":{"message":"API key not valid"}}', { status: 400 });

await assert.rejects(
  () => resolvePlaceId('bad-key', 'Canyoning Bali'),
  /Text Search 400/
);

// A successful response must yield the first place id.
global.fetch = async () =>
  new Response(
    JSON.stringify({ places: [{ id: 'ChIJabc', displayName: { text: 'Canyoning Bali' } }] }),
    { status: 200, headers: { 'content-type': 'application/json' } }
  );

assert.deepEqual(await resolvePlaceId('good-key', 'Canyoning Bali'), {
  id: 'ChIJabc',
  name: 'Canyoning Bali',
});

// No results → explicit error, not a silent null.
global.fetch = async () => new Response('{}', { status: 200 });
await assert.rejects(() => resolvePlaceId('good-key', 'nowhere'), /No place found/);

global.fetch = realFetch;
console.log('googleReviews self-check passed');
