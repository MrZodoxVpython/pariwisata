import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeI18n, sanitizeRichText } from '../routes/admin/_helpers.js';

const parse = (value) => JSON.parse(sanitizeI18n(value));

test('keeps only the public locales', () => {
  const out = parse({ id: { title: 'Halo' }, zh: { title: '你好' }, en: { title: 'Hi' }, fr: { title: 'Salut' } });
  assert.deepEqual(Object.keys(out).sort(), ['id', 'zh']);
});

test('drops non-object locale entries', () => {
  const out = parse({ id: 'not an object', zh: ['a'], en: {} });
  assert.deepEqual(out, {});
});

test('accepts a JSON string as well as an object', () => {
  const fromString = parse('{"id":{"title":"Halo"}}');
  assert.equal(fromString.id.title, 'Halo');
});

test('malformed input yields an empty object rather than throwing', () => {
  for (const input of ['{not json', null, undefined, 42, [], 'null']) {
    assert.equal(sanitizeI18n(input), '{}', `input ${String(input)} should be dropped`);
  }
});

test('strips script tags from translated HTML body', () => {
  const out = parse({
    id: { body: '<p>Halo</p><script>alert(1)</script><img src=x onerror=alert(2)>' },
  });
  assert.equal(out.id.body, '<p>Halo</p><img src="x" />');
  assert.ok(!/script|onerror/i.test(out.id.body));
});

test('strips javascript: URLs from translated links', () => {
  const out = parse({
    zh: { body: '<a href="javascript:alert(1)">click</a><a href="https://ok.test">ok</a>' },
  });
  assert.ok(!/javascript:/i.test(out.zh.body), out.zh.body);
  assert.ok(out.zh.body.includes('https://ok.test'));
});

test('keeps ordinary formatting in translated HTML', () => {
  const body = '<h2>Judul</h2><p><strong>tebal</strong> dan <em>miring</em></p><ul><li>satu</li></ul>';
  assert.equal(parse({ id: { body } }).id.body, body);
});

test('plain-text fields are not treated as HTML', () => {
  // "under < 10 kg" must survive verbatim in a field rendered as text.
  const out = parse({ id: { requirement: 'Suitable for ages under < 10 kg' } });
  assert.equal(out.id.requirement, 'Suitable for ages under < 10 kg');
});

test('drops non-string, non-array field values', () => {
  const out = parse({ id: { title: 'ok', count: 5, flag: true, nested: { a: 1 }, list: ['a', 'b'] } });
  assert.equal(out.id.title, 'ok');
  assert.equal(out.id.count, undefined);
  assert.equal(out.id.flag, undefined);
  assert.equal(out.id.nested, undefined);
  assert.deepEqual(out.id.list, ['a', 'b']);
});

test('caps oversized translations', () => {
  const out = parse({ id: { body: 'a'.repeat(200000), title: 'b'.repeat(9000), list: Array(500).fill('x') } });
  assert.ok(out.id.body.length <= 100000);
  assert.ok(out.id.title.length <= 5000);
  assert.ok(out.id.list.length <= 100);
});

test('sanitizeRichText is a no-op for empty input', () => {
  assert.equal(sanitizeRichText(undefined), '');
  assert.equal(sanitizeRichText(null), '');
  assert.equal(sanitizeRichText(''), '');
  assert.equal(sanitizeRichText(42), '');
});
