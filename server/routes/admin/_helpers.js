import sanitizeHtml from 'sanitize-html';

export function asText(value, max = 2000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

export function asNullableText(value, max = 2000) {
  const text = asText(value, max);
  return text || null;
}

export function asInt(value, fallback = 0) {
  const number = Number(value);
  return Number.isInteger(number) ? number : fallback;
}

export function asBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') return value === 'true' || value === '1' || value === 'on';
  return Boolean(value);
}

export function asArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === 'string') {
    return value
      .split('\n')
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

// Normalises a value for a json/jsonb column. The result is always a JSON
// string: node-postgres renders JS arrays as Postgres array literals, which
// jsonb rejects with "invalid input syntax for type json".
export function asJson(value, fallback = []) {
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value));
    } catch (error) {
      return JSON.stringify(fallback);
    }
  }
  if (value === undefined || value === null) return JSON.stringify(fallback);
  return JSON.stringify(value);
}

export function slugify(value, fallback = 'item') {
  const slug = asText(value, 120)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || fallback;
}

export function insertSql(table, data) {
  const columns = Object.keys(data);
  const values = columns.map((column) => data[column]);
  const placeholders = columns.map((_, index) => `$${index + 1}`);
  return {
    text: `insert into public.${table} (${columns.join(', ')}) values (${placeholders.join(', ')}) returning *`,
    values,
  };
}

export function updateSql(table, idColumn, id, data) {
  const columns = Object.keys(data);
  if (!columns.length) return null;
  const values = columns.map((column) => data[column]);
  const assignments = columns.map((column, index) => `${column} = $${index + 1}`);
  values.push(id);
  return {
    text: `update public.${table} set ${assignments.join(', ')} where ${idColumn} = $${values.length} returning *`,
    values,
  };
}

// Translations live in a jsonb column shaped { id: {...}, zh: {...} }. Only the
// public locales are accepted and each locale must be a plain object. The value
// is returned as a JSON literal string so it can be bound to jsonb directly.
const PUBLIC_LOCALES = ['id', 'zh'];

// Fields whose translated value is rendered as HTML on the public site. Every
// other translated field is rendered as a text node, which React escapes, so
// only these need a sanitizer -- running it over plain text would eat a literal
// "<" in copy such as "under < 10 kg".
const RICH_TEXT_FIELDS = new Set(['body', 'html']);

const RICH_TEXT_OPTIONS = {
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'p', 'br', 'hr', 'strong', 'b', 'em', 'i', 'u',
    'ul', 'ol', 'li', 'blockquote', 'a', 'img', 'figure', 'figcaption',
    'table', 'thead', 'tbody', 'tr', 'th', 'td', 'code', 'pre',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    img: ['src', 'alt', 'title', 'width', 'height', 'loading'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
};

/** Sanitizes a translated string that the client will inject as HTML. */
export function sanitizeRichText(value, max = 100000) {
  if (typeof value !== 'string' || !value) return '';
  return sanitizeHtml(value, RICH_TEXT_OPTIONS).slice(0, max);
}

function cleanLocaleEntry(entry) {
  const out = {};
  for (const [field, value] of Object.entries(entry)) {
    if (typeof value === 'string') {
      out[field] = RICH_TEXT_FIELDS.has(field)
        ? sanitizeRichText(value)
        : value.slice(0, 5000);
    } else if (Array.isArray(value)) {
      out[field] = value
        .filter((item) => typeof item === 'string')
        .map((item) => item.slice(0, 2000))
        .slice(0, 100);
    }
  }
  return out;
}

export function sanitizeI18n(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch (error) {
      parsed = {};
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '{}';
  const clean = {};
  for (const locale of PUBLIC_LOCALES) {
    const entry = parsed[locale];
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      clean[locale] = cleanLocaleEntry(entry);
    }
  }
  return JSON.stringify(clean);
}
