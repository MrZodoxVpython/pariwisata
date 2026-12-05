import { useEffect, useState } from 'react';
import adminApi from '../api';
import PageHeader from '../components/PageHeader';
import Field from '../components/Field';

const FIELDS = [
  ['name', 'Site / brand name'],
  ['url', 'Website URL'],
  ['phone', 'Phone (display)'],
  ['phone_href', 'Phone (digits for links)'],
  ['email', 'Public email'],
  ['address', 'Address'],
  ['hours', 'Opening hours'],
  ['instagram', 'Instagram URL'],
  ['facebook', 'Facebook URL'],
  ['whatsapp', 'WhatsApp link (https://wa.me/…)'],
  ['tripadvisor_url', 'TripAdvisor reviews URL'],
  ['currency', 'Default currency'],
  ['map_url', 'Map URL'],
];

const MODES = [
  ['auto', 'Automatic — find the place by name, then keep it in sync'],
  ['manual', 'Manual — use the Place ID exactly as entered'],
  ['off', 'Off — use the curated reviews in the database'],
];

export default function Settings() {
  const [form, setForm] = useState(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    adminApi
      .get('/settings')
      .then((payload) => setForm(payload.settings || {}))
      .catch((err) => setError(err.message));
  }, []);

  const set = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSaved('');
    try {
      const payload = await adminApi.put('/settings', form);
      setForm(payload.settings || form);
      setSaved('Settings saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const testGoogle = async () => {
    setTesting(true);
    setError('');
    setSaved('');
    setTestResult(null);
    try {
      const payload = await adminApi.post('/settings/google/test', {
        google_api_key: form.google_api_key,
        google_query: form.google_query,
        google_mode: form.google_mode,
        google_place_id: form.google_mode === 'manual' ? form.google_place_id : '',
      });
      setTestResult(payload);
      setForm((prev) => ({
        ...prev,
        google_place_id: payload.placeId,
        google_api_key: prev.google_api_key === '••••••••' ? prev.google_api_key : '••••••••',
        google_api_key_set: true,
      }));
    } catch (err) {
      setError(err.message);
    } finally {
      setTesting(false);
    }
  };

  if (!form) return <div className="admin-panel"><p className="admin-muted">Loading settings…</p></div>;

  const mode = form.google_mode || 'auto';

  return (
    <>
      <PageHeader title="Site settings" subtitle="Contact details, social links and announcements used across the website." />
      {error ? <p className="admin-error">{error}</p> : null}
      {saved ? <p className="admin-success">{saved}</p> : null}

      <form className="admin-form" onSubmit={save}>
        <section className="admin-panel">
          <h2>Brand &amp; contact</h2>
          <div className="admin-grid-2 form">
            {FIELDS.map(([key, label]) => (
              <Field key={key} label={label}>
                <input value={form[key] || ''} onChange={(event) => set(key, event.target.value)} />
              </Field>
            ))}
          </div>
        </section>

        <section className="admin-panel">
          <h2>Google rating &amp; reviews</h2>
          <p className="admin-muted">
            Paste a Google Places API key to show the live Google rating and latest reviews on the
            home page. Leave it empty to use the curated reviews below.
          </p>

          <Field
            label="Google Places API key"
            hint={
              form.google_api_key_set
                ? 'A key is saved. Leave the mask untouched to keep it, or paste a new key to replace it.'
                : 'Create one in Google Cloud Console with “Places API (New)” enabled.'
            }
          >
            <input
              type="password"
              autoComplete="off"
              placeholder={form.google_api_key_set ? '••••••••' : 'AIza…'}
              value={form.google_api_key || ''}
              onChange={(event) => set('google_api_key', event.target.value)}
            />
          </Field>

          <Field label="Mode">
            <select value={mode} onChange={(event) => set('google_mode', event.target.value)}>
              {MODES.map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>

          {mode !== 'off' ? (
            <div className="admin-grid-2 form">
              <Field
                label="Search query"
                hint="Used in automatic mode to look up the place. Defaults to the site name."
              >
                <input
                  value={form.google_query || ''}
                  placeholder={form.name || 'Canyoning Bali'}
                  onChange={(event) => set('google_query', event.target.value)}
                />
              </Field>
              <Field
                label="Place ID"
                hint={
                  mode === 'auto'
                    ? 'Filled in automatically by the test button. You can also paste one here.'
                    : 'Required in manual mode. Find it with the Google Place ID Finder.'
                }
              >
                <input
                  value={form.google_place_id || ''}
                  placeholder="ChIJ…"
                  onChange={(event) => set('google_place_id', event.target.value)}
                />
              </Field>
            </div>
          ) : null}

          {mode !== 'off' ? (
            <div className="admin-inline-actions">
              <button type="button" className="admin-btn" onClick={testGoogle} disabled={testing}>
                {testing ? 'Contacting Google…' : 'Save & fetch now'}
              </button>
              {form.google_resolved_at ? (
                <span className="admin-muted">
                  Last resolved {new Date(form.google_resolved_at).toLocaleString('en-GB')}
                </span>
              ) : null}
            </div>
          ) : null}

          {form.google_last_error ? (
            <p className="admin-error">Last Google error: {form.google_last_error}</p>
          ) : null}

          {testResult ? (
            <div className="admin-panel admin-panel-flat">
              <p className="admin-success">
                Connected to <strong>{testResult.google.name}</strong>
                {testResult.resolvedName ? ` (resolved from “${testResult.resolvedName}”)` : ''} —
                {' '}{testResult.google.rating ?? '–'} ★ from {testResult.google.count} reviews.
              </p>
              <p className="admin-muted">Place ID: <code>{testResult.placeId}</code></p>
              {testResult.google.reviews.length ? (
                <ul className="admin-review-preview">
                  {testResult.google.reviews.map((review) => (
                    <li key={review.id}>
                      <b>{review.author}</b> · {review.rating}★ · {review.relativeDate}
                      <p>{review.text}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="admin-note">
                  Google returned the rating but no review text for this place. The site will show
                  the Google rating and fall back to the curated reviews below — nothing breaks.
                </p>
              )}
            </div>
          ) : null}
        </section>

        <section className="admin-panel">
          <h2>Announcement banner</h2>
          <Field label="Announcement text" hint="Shown at the top of the public site when enabled.">
            <textarea rows={2} value={form.announcement || ''} onChange={(event) => set('announcement', event.target.value)} />
          </Field>
          <label className="admin-check">
            <input type="checkbox" checked={Boolean(form.announcement_active)} onChange={(event) => set('announcement_active', event.target.checked)} />
            Show announcement banner
          </label>
        </section>

        <section className="admin-panel">
          <h2>New booking notifications</h2>
          <p className="admin-muted">Notifications are queued and sent by the notification worker. Email needs RESEND_API_KEY; WhatsApp needs FONNTE_TOKEN (server environment variables).</p>
          <div className="admin-grid-2 form">
            <Field label="Notify email" hint="Receives new booking and contact alerts.">
              <input type="email" value={form.notify_email || ''} onChange={(event) => set('notify_email', event.target.value)} />
            </Field>
            <Field label="Notify WhatsApp" hint="Phone number that receives alerts, e.g. 6281339578001.">
              <input value={form.notify_whatsapp || ''} onChange={(event) => set('notify_whatsapp', event.target.value)} />
            </Field>
          </div>
        </section>

        <div className="admin-sticky-actions">
          <button type="submit" className="admin-btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button>
        </div>
      </form>
    </>
  );
}
