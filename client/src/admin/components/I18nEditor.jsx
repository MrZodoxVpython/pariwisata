import { useState } from 'react';
import Field from './Field';

// Editor for the `i18n` JSONB column.
//
// Rows keep their English source columns untouched; translations live beside
// them as { id: {...}, zh: {...} }. This widget edits one locale at a time so
// editors never have to touch raw JSON.
//
// `fields` describes what can be translated:
//   [{ key: 'short', label: 'Short description', type: 'text' | 'textarea' | 'list' | 'itinerary' }]

const LOCALE_LABELS = [
  { code: 'id', label: 'Bahasa Indonesia' },
  { code: 'zh', label: '中文 (Mandarin)' },
];

const EMPTY_LOCALE = {};

function toText(value) {
  return typeof value === 'string' ? value : '';
}

function toList(value) {
  return Array.isArray(value) ? value.join('\n') : '';
}

function fromList(value) {
  return value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

export default function I18nEditor({ value, onChange, fields }) {
  const [locale, setLocale] = useState('id');
  const i18n = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const current = i18n[locale] || EMPTY_LOCALE;

  const setLocaleField = (key, next) => {
    const entry = { ...(i18n[locale] || {}) };
    if (next === '' || next === null || next === undefined || (Array.isArray(next) && next.length === 0)) {
      delete entry[key];
    } else {
      entry[key] = next;
    }
    const nextI18n = { ...i18n };
    if (Object.keys(entry).length) nextI18n[locale] = entry;
    else delete nextI18n[locale];
    onChange(nextI18n);
  };

  const filled = LOCALE_LABELS.reduce(
    (total, item) => total + Object.keys(i18n[item.code] || {}).length,
    0
  );

  return (
    <div className="admin-panel" style={{ padding: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <div>
          <strong>Translations</strong>
          <p className="admin-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
            English stays the source. Leave a field empty to fall back to English.
            {filled ? ` ${filled} field${filled === 1 ? '' : 's'} translated.` : ''}
          </p>
        </div>
        <div className="admin-inline">
          {LOCALE_LABELS.map((item) => (
            <button
              key={item.code}
              type="button"
              className={`admin-btn sm ${locale === item.code ? 'primary' : 'ghost'}`}
              onClick={() => setLocale(item.code)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {fields.map((field) => {
        if (field.type === 'list') {
          return (
            <Field key={field.key} label={`${field.label} (${LOCALE_LABELS.find((l) => l.code === locale)?.label})`}>
              <textarea
                rows={4}
                value={toList(current[field.key])}
                placeholder="One item per line"
                onChange={(event) => setLocaleField(field.key, fromList(event.target.value))}
              />
            </Field>
          );
        }

        if (field.type === 'itinerary') {
          const steps = Array.isArray(current[field.key]) ? current[field.key] : [];
          return (
            <Field key={field.key} label={`${field.label} — one "Title | Text" per line, in order`}>
              <textarea
                rows={5}
                value={steps.map((step) => `${toText(step.title)} | ${toText(step.text)}`).join('\n')}
                onChange={(event) =>
                  setLocaleField(
                    field.key,
                    event.target.value
                      .split('\n')
                      .map((line) => line.split('|'))
                      .filter((parts) => parts.some((part) => part.trim()))
                      .map((parts) => ({ title: (parts[0] || '').trim(), text: (parts[1] || '').trim() }))
                  )
                }
              />
            </Field>
          );
        }

        if (field.type === 'textarea') {
          return (
            <Field key={field.key} label={field.label}>
              <textarea
                rows={4}
                value={toText(current[field.key])}
                onChange={(event) => setLocaleField(field.key, event.target.value)}
              />
            </Field>
          );
        }

        return (
          <Field key={field.key} label={field.label}>
            <input
              value={toText(current[field.key])}
              onChange={(event) => setLocaleField(field.key, event.target.value)}
            />
          </Field>
        );
      })}
    </div>
  );
}
