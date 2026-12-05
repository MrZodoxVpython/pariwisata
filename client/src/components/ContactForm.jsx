import { useState } from 'react';
import Icon from './Icon';
import api from '../lib/api';
import { useApp, useSite } from '../context/AppContext';

/**
 * Contact form shared by the home page and the contact page.
 *
 * Messages are stored through POST /api/contact (and queued for the team's
 * notification channel). WhatsApp is still offered as a shortcut after the
 * message has been saved.
 */
export default function ContactForm({ idPrefix = 'ct' }) {
  const site = useSite();
  const { notify } = useApp();
  const whatsapp = site.whatsapp || `https://wa.me/${site.phoneHref}`;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  const buildWhatsAppHref = () => {
    const text = [
      name ? `Name: ${name}` : null,
      email ? `Email: ${email}` : null,
      whatsappNumber ? `WhatsApp: ${whatsappNumber}` : null,
      message ? `\n${message}` : null,
    ].filter(Boolean).join('\n');
    return `${whatsapp}?text=${encodeURIComponent(text)}`;
  };

  const onSubmit = async (event) => {
    event.preventDefault();
    setError('');
    if (!name.trim() || !whatsappNumber.trim() || !message.trim()) {
      setError('Please fill in your name, WhatsApp number and message.');
      return;
    }
    setSending(true);
    try {
      await api.createContactMessage({
        name: name.trim(),
        email: email.trim(),
        whatsapp: whatsappNumber.trim(),
        message: message.trim(),
      });
      setSent(true);
      setName('');
      setEmail('');
      setWhatsappNumber('');
      setMessage('');
      notify('Message sent. We will reply shortly.');
    } catch (err) {
      const detail = err.details?.[0];
      setError(detail?.message || err.message || 'Could not send your message. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <form className="contact-form" id={`${idPrefix}Form`} noValidate onSubmit={onSubmit}>
        <div className="field">
          <label htmlFor={`${idPrefix}Name`}>Your name <span className="req">*</span></label>
          <input
            id={`${idPrefix}Name`}
            name="name"
            type="text"
            autoComplete="name"
            placeholder="Full name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}Email`}>Email</label>
          <input
            id={`${idPrefix}Email`}
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}Whatsapp`}>WhatsApp number <span className="req">*</span></label>
          <input
            id={`${idPrefix}Whatsapp`}
            name="whatsapp"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+62 813 3957 8001"
            required
            value={whatsappNumber}
            onChange={(event) => setWhatsappNumber(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}Message`}>Message <span className="req">*</span></label>
          <textarea
            id={`${idPrefix}Message`}
            name="message"
            placeholder="Hi, we are 2 adults looking at Egar Canyon around..."
            required
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </div>
        {error && <p className="error" style={{ display: 'block' }}>{error}</p>}
        <button className={`btn btn-primary${sending ? ' processing' : ''}`} type="submit" disabled={sending}>
          {sending ? 'Sending…' : 'Send message'}
        </button>
      </form>
      <p className="form-note">
        {sent ? (
          <span>Thanks — your message is with us. We usually reply within 15 minutes during opening hours.</span>
        ) : (
          <>
            Prefer to chat? <a href={buildWhatsAppHref()} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--brand-dark)', textDecoration: 'underline' }}>Send the same message on WhatsApp</a>{' '}
            or email <a href={`mailto:${site.email}`} style={{ color: 'var(--brand-dark)', textDecoration: 'underline' }}>{site.email}</a>.
          </>
        )}
      </p>
    </>
  );
}
