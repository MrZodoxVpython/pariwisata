import { useEffect, useMemo, useRef, useState } from 'react';
import Dialog from './Dialog';
import Icon from './Icon';
import DatePickerCalendar from './DatePickerCalendar';
import { useApp, useSite } from '../context/AppContext';
import api from '../lib/api';
import { addDays, formatMoney, localISO, tourImage } from '../lib/format';

const MAX_PEOPLE = 50;

// One entry per payment option: `value` is the form's internal name, while
// `apiMethod` is the name the server and `GET /api/payments/methods` use.
const METHOD_OPTIONS = [
  {
    value: 'qris',
    apiMethod: 'qris',
    label: 'QRIS',
    icon: 'qr',
    blurb: 'You will be redirected to the secure DOKU page to scan a QRIS code with any bank or e-wallet app.',
  },
  {
    value: 'bank',
    apiMethod: 'atm_bersama',
    label: 'Bank Transfer (Virtual Account)',
    icon: 'bank',
    blurb: 'You will be redirected to the secure DOKU page to get a virtual account number for one of the supported banks.',
  },
  {
    value: 'card',
    apiMethod: 'card',
    label: 'Visa / Credit Card',
    icon: 'card',
    blurb: 'You will be redirected to the secure DOKU page to pay with Visa, Mastercard or another credit card.',
  },
  {
    value: 'bitcoin',
    apiMethod: 'bitcoin',
    label: 'Bitcoin',
    icon: 'bitcoin',
    blurb: 'You will receive a Bitcoin invoice with an address and the exact BTC amount. Send the transfer, then confirm it on the next page.',
  },
];

const METHOD_BY_VALUE = Object.fromEntries(METHOD_OPTIONS.map((option) => [option.value, option]));

// Calendar UIDs only need to be unique per event; using the deploying host keeps
// them stable without hardcoding a domain the project may not own.
function calendarHost() {
  if (typeof window === 'undefined' || !window.location.hostname) return 'localhost';
  return window.location.hostname;
}

function depositOf(total) {
  return Math.round((total * 0.25) / 1000) * 1000;
}

function makeRef() {
  const random = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `CB-${new Date().getFullYear()}-${random}`;
}

export default function BookingDialog() {
  const { bookingTourId, bookingPrefill, closeBooking, content, currency, notify, openPolicy } = useApp();
  const site = useSite();
  const { tours, pickups } = content;
  const open = bookingTourId !== null;

  const [step, setStep] = useState(1);
  const [tourId, setTourId] = useState('');
  const [date, setDate] = useState('');
  const [remaining, setRemaining] = useState(null);
  const [people, setPeople] = useState('');
  const [pickupId, setPickupId] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [country, setCountry] = useState('');
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(false);
  const [policy, setPolicy] = useState(false);
  const [payPlan, setPayPlan] = useState('deposit');
  const [payMethod, setPayMethod] = useState('qris');
  // Methods the server says can succeed right now. Starts null ("unknown") so
  // the form can render its previous default until the small lookup answers.
  const [methods, setMethods] = useState(null);
  const [errors, setErrors] = useState({});
  const [processing, setProcessing] = useState(false);
  const [bookingRef, setBookingRef] = useState('');
  const [submitError, setSubmitError] = useState('');
  const toastTimer = useRef(null);

  const tour = tours.find((item) => item.id === tourId) || tours[0];
  const pickup = pickups.find((item) => item.id === pickupId) || pickups[0];
  // Guests are limited by the canyon capacity and by what is left on the
  // selected date (remaining comes from the availability endpoint).
  const capacity = Math.min(tour?.dailyCapacity || 8, MAX_PEOPLE);
  const maxPeople = Math.max(1, Math.min(capacity, remaining ?? capacity));
  const peopleOptions = useMemo(
    () => Array.from({ length: maxPeople }, (_, index) => index + 1),
    [maxPeople]
  );

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setTourId(bookingTourId || tours[0]?.id || '');
    setDate(bookingPrefill?.date || addDays(localISO(), 1));
    setRemaining(null);
    setPeople(Number(bookingPrefill?.people) || '');
    setPickupId(pickups[0]?.id || '');
    setName('');
    setEmail('');
    setPhone('');
    setCountry('');
    setNotes('');
    setConsent(false);
    setPolicy(false);
    setPayPlan('deposit');
    setPayMethod('qris');
    setErrors({});
    setProcessing(false);
    setBookingRef('');
    setSubmitError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingTourId, open]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  // Ask which methods are actually usable (gateway configured, channel not
  // disabled by an admin). A failure is non-fatal: keep the previous default
  // and let the server-side guard catch a bad choice at submit time.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    api
      .getPaymentMethods()
      .then((payload) => {
        if (!cancelled) setMethods(payload?.methods || null);
      })
      .catch(() => {
        if (!cancelled) setMethods(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Keep the guest count within the selected canyon's daily capacity. An empty
  // value means "not chosen yet", so leave it empty instead of forcing a 1.
  useEffect(() => {
    setPeople((current) => (current === '' ? current : Math.min(Math.max(1, current), maxPeople)));
  }, [maxPeople]);

  // Until the lookup answers, show all four (the old behaviour). Afterwards,
  // show only the methods that can actually succeed.
  const visibleMethods = useMemo(
    () =>
      methods
        ? METHOD_OPTIONS.filter((option) => methods[option.apiMethod]?.enabled)
        : METHOD_OPTIONS,
    [methods]
  );

  // Keep the selection valid: if the chosen method is hidden (or nothing is
  // chosen yet), fall back to the first method still on offer.
  useEffect(() => {
    if (visibleMethods.length === 0) return;
    if (!visibleMethods.some((option) => option.value === payMethod)) {
      setPayMethod(visibleMethods[0].value);
    }
  }, [visibleMethods, payMethod]);

  const totals = useMemo(() => {
    const price = Number(tour?.price) || 0;
    const subtotal = price * people;
    const pickupFee = Number(pickup?.fee) || 0;
    const total = subtotal + pickupFee;
    return { price, subtotal, pickupFee, total, deposit: depositOf(total) };
  }, [tour, people, pickup]);

  const amount = payPlan === 'deposit' ? totals.deposit : totals.total;
  const money = (value) => formatMoney(value, currency);

  const fail = (field, message) => {
    setErrors((current) => ({ ...current, [field]: message }));
    return false;
  };

  const validateStep = (target) => {
    setErrors({});
    if (target === 1) {
      if (!tour) return fail('tour', 'Choose a canyon.');
      if (!date) return fail('date', 'Choose your preferred date.');
      if (date < localISO()) return fail('date', 'Choose a date from today onwards.');
      if (remaining === 0) return fail('date', 'That date is fully booked. Pick another day.');
      if (!people) return fail('people', 'Choose the number of guests.');
      if (people > maxPeople) return fail('people', `Only ${maxPeople} spot(s) left on that date.`);
      if (!pickup) return fail('pickup', 'Choose a pickup area.');
    }
    if (target === 2) {
      if (!name.trim()) return fail('name', 'Enter your full name.');
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('email', 'Enter a valid email.');
      if (phone.replace(/\D/g, '').length < 7) return fail('phone', 'Enter a valid WhatsApp number.');
      if (!consent) return fail('consent', 'Please accept the terms and privacy policy.');
    }
    if (target === 3) {
      // The chosen method must still be one the server offers — a channel can
      // be switched off while this dialog is open.
      if (!METHOD_BY_VALUE[payMethod] || (methods && !visibleMethods.some((option) => option.value === payMethod))) {
        return fail('payMethod', 'Choose an available payment method.');
      }
      if (!policy) return fail('policy', 'Please accept the cancellation policy.');
    }
    return true;
  };

  const goStep = (target) => {
    if (target > step && !validateStep(step)) return;
    setStep(target);
  };

  const summaryText = () => {
    const lines = [
      `Canyoning Bali booking ${bookingRef || ''}`.trim(),
      `Canyon: ${tour?.name || '—'}`,
      `Date: ${date || '—'}`,
      `Guests: ${people}`,
      `Pickup: ${pickup?.label || '—'}`,
      `Total: ${money(totals.total)}`,
      `Paid now (${payPlan === 'deposit' ? '25% deposit' : 'full amount'}): ${money(amount)}`,
    ];
    return lines.join('\n');
  };

  const whatsappSend = `https://wa.me/${site.phoneHref}?text=${encodeURIComponent(summaryText())}`;
  const emailSend = `mailto:${site.email}?subject=${encodeURIComponent(`Booking ${bookingRef} — Canyoning Bali`)}&body=${encodeURIComponent(summaryText())}`;

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!validateStep(3)) return;
    setProcessing(true);
    setSubmitError('');
    const reference = makeRef();
    try {
      const payload = await api.createBooking({
        tourId: tour.id,
        date,
        people,
        pickupId,
        name,
        email,
        whatsapp: phone,
        message: [
          notes,
          `Payment: ${payPlan === 'deposit' ? '25% deposit' : 'full amount'} via ${payMethod}.`,
          `Reference: ${reference}`,
        ].filter(Boolean).join('\n'),
      });
      const bookingId = payload.booking.id;
      setBookingRef(String(bookingId).slice(0, 8).toUpperCase());

      // QRIS, bank transfer and card go through DOKU Checkout: create the
      // transaction server-side, then send the guest to DOKU's payment page.
      if (payMethod === 'qris' || payMethod === 'bank' || payMethod === 'card') {
        const method = METHOD_BY_VALUE[payMethod].apiMethod;
        const payment = await api.createPayment({
          bookingId,
          method,
          plan: payPlan === 'deposit' ? 'deposit' : 'full',
        });
        const order = payment.payment?.merchantOrderId;
        if (payment.alreadyPaid && order) {
          window.location.href = `/payment-result?order=${encodeURIComponent(order)}`;
          return;
        }
        if (payment.payment?.paymentUrl) {
          window.location.href = payment.payment.paymentUrl;
          return;
        }
        if (order) {
          window.location.href = `/payment-result?order=${encodeURIComponent(order)}`;
          return;
        }
        throw new Error('Could not start the payment. Please try again.');
      }

      // Bitcoin is settled outside the gateway: the server issues an invoice
      // (address + exact BTC amount locked at the quoted rate), and the
      // payment-result page shows how to pay and where to submit the txid.
      if (payMethod === 'bitcoin') {
        const payment = await api.createPayment({
          bookingId,
          method: 'bitcoin',
          plan: payPlan === 'deposit' ? 'deposit' : 'full',
        });
        const order = payment.payment?.merchantOrderId;
        if (order) {
          window.location.href = `/payment-result?order=${encodeURIComponent(order)}`;
          return;
        }
        throw new Error('Could not start the Bitcoin payment. Please try again.');
      }

      setStep(4);
      notify('Booking request sent.');
    } catch (err) {
      // The chosen method turned out to be unusable (DOKU channel inactive, or
      // an admin switched it off after this form loaded). Refresh the list so
      // the guest sees the remaining options, and stay on the payment step.
      if (err.code === 'PAYMENT_METHOD_UNAVAILABLE') {
        setSubmitError(err.message || 'That payment method is unavailable right now.');
        api
          .getPaymentMethods()
          .then((payload) => setMethods(payload?.methods || null))
          .catch(() => {});
        return;
      }
      const detail = err.details?.[0];
      setSubmitError(detail?.message || err.message || 'Could not send your booking request.');
      if (detail?.field === 'date' && Number.isInteger(detail.remaining)) {
        setRemaining(detail.remaining);
        setPeople((current) => Math.min(current, Math.max(1, detail.remaining)));
        setStep(1);
      }
    } finally {
      setProcessing(false);
    }
  };

  const downloadCalendar = () => {
    const start = (date || localISO()).replace(/-/g, '');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Canyoning Bali//Booking//EN',
      'BEGIN:VEVENT',
      `UID:${Date.now()}@${calendarHost()}`,
      `DTSTART;VALUE=DATE:${start}`,
      `SUMMARY:Canyoning Bali — ${tour?.name || 'Canyon day'}`,
      `DESCRIPTION:${summaryText().replace(/\n/g, '\\n')}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `canyoning-bali-${tour?.id || 'booking'}.ics`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const fieldClass = (key) => `field${errors[key] ? ' has-error' : ''}`;
  const errorFor = (key) => (errors[key] ? <span className="error">{errors[key]}</span> : null);

  return (
    <Dialog open={open} onClose={closeBooking} className="booking-dialog" labelledBy="bookingTitle">
      <div className="dialog-card">
        <button className="dialog-close" type="button" onClick={closeBooking} aria-label="Close booking form"><Icon name="close" /></button>
        <div className="dialog-head">
          <span className="kicker">Book your adventure</span>
          <h2 id="bookingTitle">Check availability</h2>
          <p>Choose your canyon, pick a date, then pay securely online. Complete your booking in three steps.</p>
        </div>
        <ol className="stepper" aria-label="Booking steps">
          <li className={step === 1 ? 'active' : step > 1 ? 'done' : ''}><span>{step > 1 ? '✓' : '1'}</span> Trip</li>
          <li className={step === 2 ? 'active' : step > 2 ? 'done' : ''}><span>{step > 2 ? '✓' : '2'}</span> Details</li>
          <li className={step === 3 ? 'active' : step > 3 ? 'done' : ''}><span>{step > 3 ? '✓' : '3'}</span> Payment</li>
        </ol>
        <p id="bookingStepStatus" className="hint" role="status" aria-live="polite" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
          Step {Math.min(step, 3)} of 3: {step === 1 ? 'Trip details' : step === 2 ? 'Your details' : 'Review and payment'}
        </p>
        <form id="bookingForm" noValidate onSubmit={handleSubmit}>
          <section className="booking-step" data-step="1" hidden={step !== 1}>
            <h3>Tell us about your trip</h3>
            <p className="step-sub">Choose a canyon, date and group size. You can adjust everything before sending.</p>
            <div className="form-grid">
              <div className={`${fieldClass('tour')} full`}>
                <label htmlFor="bkTour">Canyon <span className="req">*</span></label>
                <select id="bkTour" name="tour" required value={tourId} onChange={(event) => { setTourId(event.target.value); setRemaining(null); }}>
                  {tours.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.level}</option>)}
                </select>
                {errorFor('tour')}
              </div>
              <div className={`${fieldClass('date')} full`}>
                <label htmlFor="bkDate">Preferred date <span className="req">*</span></label>
                <DatePickerCalendar
                  tourId={tour?.id}
                  value={date}
                  onChange={(iso, spots) => {
                    setDate(iso);
                    setRemaining(spots);
                    setPeople((current) =>
                      current === '' ? current : Math.min(Math.max(1, current), Math.max(1, spots))
                    );
                  }}
                />
                {date && remaining !== null ? (
                  <span className={`dp-status${remaining === 0 ? ' is-error' : ''}`}>
                    {remaining === 0
                      ? 'This date is fully booked. Pick another day.'
                      : `${remaining} spot(s) left on this date.`}
                  </span>
                ) : null}
                {errorFor('date')}
                <span className="hint">We confirm the exact start time by WhatsApp.</span>
              </div>
              <div className={fieldClass('people')}>
                <label htmlFor="bkPeople">Guests <span className="req">*</span></label>
                <select id="bkPeople" name="people" required value={people} onChange={(event) => setPeople(event.target.value === '' ? '' : Number(event.target.value))}>
                  <option value="">Select guests</option>
                  {peopleOptions.map((count) => <option key={count} value={count}>{count} {count === 1 ? 'guest' : 'guests'}</option>)}
                </select>
                {errorFor('people')}
              </div>
              <div className={`${fieldClass('pickup')} full`}>
                <label htmlFor="bkPickup">Pickup area <span className="req">*</span></label>
                <select id="bkPickup" name="pickup" required value={pickupId} onChange={(event) => setPickupId(event.target.value)}>
                  {pickups.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
                {errorFor('pickup')}
                <span className="hint">Pickup fees are per group and confirmed in your quote.</span>
              </div>
            </div>
            <div className="price-box" id="priceBox" aria-live="polite">
              <div className="price-row"><span>{people ? `${people} ${people === 1 ? 'guest' : 'guests'}` : 'Guests'} × {money(totals.price)}</span><span>{money(totals.subtotal)}</span></div>
              <div className="price-row"><span>Pickup · {pickup?.label || '—'}</span><span>{money(totals.pickupFee)}</span></div>
              <div className="price-row total"><span>Total</span><strong>{money(totals.total)}</strong></div>
              <p className="currency-note">25% deposit: {money(totals.deposit)} · Prices in IDR; converted amounts are approximate.</p>
            </div>
            <div className="dialog-actions">
              <button className="btn btn-primary" type="button" onClick={() => goStep(2)}>Continue <Icon name="arrow" /></button>
            </div>
          </section>

          <section className="booking-step" data-step="2" hidden={step !== 2}>
            <h3>Your details</h3>
            <p className="step-sub">We use these details only to confirm your booking and arrange pickup.</p>
            <div className="form-grid">
              <div className={fieldClass('name')}>
                <label htmlFor="bkName">Full name <span className="req">*</span></label>
                <input id="bkName" name="name" type="text" autoComplete="name" placeholder="Full name" required value={name} onChange={(event) => setName(event.target.value)} />
                {errorFor('name')}
              </div>
              <div className={fieldClass('email')}>
                <label htmlFor="bkEmail">Email <span className="req">*</span></label>
                <input id="bkEmail" name="email" type="email" autoComplete="email" placeholder="you@example.com" required value={email} onChange={(event) => setEmail(event.target.value)} />
                {errorFor('email')}
              </div>
              <div className={fieldClass('phone')}>
                <label htmlFor="bkPhone">WhatsApp number <span className="req">*</span></label>
                <input id="bkPhone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="+62 813 3957 8001" required value={phone} onChange={(event) => setPhone(event.target.value)} />
                {errorFor('phone')}
              </div>
              <div className="field">
                <label htmlFor="bkCountry">Country</label>
                <input id="bkCountry" name="country" type="text" autoComplete="country-name" placeholder="Australia" value={country} onChange={(event) => setCountry(event.target.value)} />
              </div>
              <div className="field full">
                <label htmlFor="bkNotes">Anything we should know?</label>
                <textarea id="bkNotes" name="notes" placeholder="Swimming ability, experience, dietary needs, pickup address..." value={notes} onChange={(event) => setNotes(event.target.value)} />
              </div>
            </div>
            <label className="checkline">
              <input id="bkConsent" name="consent" type="checkbox" required checked={consent} onChange={(event) => setConsent(event.target.checked)} />
              <span>I agree to the <a href="#" onClick={(event) => { event.preventDefault(); openPolicy('terms'); }}>terms</a> and <a href="#" onClick={(event) => { event.preventDefault(); openPolicy('privacy'); }}>privacy policy</a>. <span className="req">*</span></span>
            </label>
            {errorFor('consent')}
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => goStep(1)}>Back</button>
              <button className="btn btn-primary" type="button" onClick={() => goStep(3)}>Review booking <Icon name="arrow" /></button>
            </div>
          </section>

          <section className="booking-step" data-step="3" hidden={step !== 3}>
            <h3>Review &amp; payment</h3>
            <p className="step-sub">Check your trip, choose how much to pay, then complete your booking.</p>
            <div className="summary-card" id="bookingSummary">
              <div className="summary-tour">
                <img src={tourImage(tour, 240)} alt="" />
                <div><b>{tour?.name}</b><small>{tour?.duration} · {tour?.level}</small></div>
              </div>
              <div className="summary-line"><span>Date</span><b>{date || '—'}</b></div>
              <div className="summary-line"><span>Guests</span><b>{people}</b></div>
              <div className="summary-line"><span>Pickup</span><b>{pickup?.label || '—'}</b></div>
              <div className="summary-line"><span>Total</span><b>{money(totals.total)}</b></div>
            </div>

            <div className="pay-block">
              <div className="pay-head">
                <h4>1. Payment amount</h4>
                <span className="badge-chip"><Icon name="lock" /> Secure payment</span>
              </div>
              <div className="pay-plans" role="radiogroup" aria-label="Payment amount">
                <label className={`pay-option${payPlan === 'deposit' ? ' selected' : ''}`}>
                  <input type="radio" name="payPlan" value="deposit" checked={payPlan === 'deposit'} onChange={() => setPayPlan('deposit')} />
                  <span className="pay-radio" aria-hidden="true" />
                  <span><b>25% deposit</b><small>{money(totals.deposit)}</small></span>
                </label>
                <label className={`pay-option${payPlan === 'full' ? ' selected' : ''}`}>
                  <input type="radio" name="payPlan" value="full" checked={payPlan === 'full'} onChange={() => setPayPlan('full')} />
                  <span className="pay-radio" aria-hidden="true" />
                  <span><b>Pay in full</b><small>{money(totals.total)}</small></span>
                </label>
              </div>

              <div className="pay-head" style={{ marginTop: 14 }}>
                <h4>2. Payment method</h4>
                <span className="hint">Charged in IDR</span>
              </div>
              <div className="pay-methods" role="radiogroup" aria-label="Payment method">
                {visibleMethods.map((option) => (
                  <label
                    key={option.value}
                    className={`pay-option pay-option-method${payMethod === option.value ? ' selected' : ''}`}
                  >
                    <input
                      type="radio"
                      name="payMethod"
                      value={option.value}
                      checked={payMethod === option.value}
                      onChange={() => setPayMethod(option.value)}
                    />
                    <span className="pay-radio" aria-hidden="true" />
                    <Icon name={option.icon} className="icon pay-icon" />
                    <b>{option.label}</b>
                  </label>
                ))}
              </div>
              {visibleMethods.length === 0 ? (
                <p className="error" style={{ display: 'block' }}>
                  No online payment method is available right now. Please message the team and we
                  will arrange payment directly.
                </p>
              ) : null}
              {errorFor('payMethod')}

              <div className="pay-panel">
                <p className="hint" style={{ marginTop: 4 }}>
                  {METHOD_BY_VALUE[payMethod]?.blurb || ''}
                </p>
              </div>

              <div className="pay-total">
                <div><small>Pay now</small><strong>{money(amount)}</strong></div>
                <span className="pay-secure"><Icon name="lock" /> Secure checkout</span>
              </div>
              <div className="pay-note">
                <Icon name="lock" />
                <span>
                  {payMethod === 'bitcoin'
                    ? 'Bitcoin is settled on-chain. The rate is locked for this invoice, and the team confirms your transfer once it is visible on the network.'
                    : 'Payments are processed securely by DOKU. Your payment details are never stored on our servers.'}
                </span>
              </div>
            </div>

            <label className="checkline">
              <input id="bkPolicy" name="policy" type="checkbox" required checked={policy} onChange={(event) => setPolicy(event.target.checked)} />
              <span>I understand the <a href="#" onClick={(event) => { event.preventDefault(); openPolicy('cancellation'); }}>cancellation and weather policy</a>. <span className="req">*</span></span>
            </label>
            {errorFor('policy')}
            {submitError && <p className="error" style={{ display: 'block', marginTop: 10 }}>{submitError}</p>}
            <div className="dialog-actions">
              <button className="btn btn-ghost" type="button" onClick={() => goStep(2)} disabled={processing}>Back</button>
              <button className={`btn btn-primary${processing ? ' processing' : ''}`} type="submit" disabled={processing || visibleMethods.length === 0}>
                {processing ? 'Processing payment...' : `Pay ${payPlan === 'deposit' ? 'deposit' : 'in full'}`}
              </button>
            </div>
            <p className="dialog-note">After payment you will receive a booking reference and the option to send your booking details by WhatsApp or email.</p>
          </section>

          <section className="booking-step success" data-step="4" hidden={step !== 4}>
            <div className="success-icon" aria-hidden="true">✓</div>
            <h3>Booking confirmed</h3>
            <p>Payment approved. Your reference is <strong>{bookingRef || '—'}</strong>. Send your confirmation by WhatsApp or email so the team can lock in the date and pickup time.</p>
            <div className="summary-card" id="successSummary">
              <div className="summary-line"><span>Canyon</span><b>{tour?.name}</b></div>
              <div className="summary-line"><span>Date</span><b>{date}</b></div>
              <div className="summary-line"><span>Guests</span><b>{people}</b></div>
              <div className="summary-line"><span>Pickup</span><b>{pickup?.label}</b></div>
              <div className="summary-line"><span>Paid</span><b>{money(amount)}</b></div>
            </div>
            <div className="dialog-actions">
              <a className="btn btn-primary" href={whatsappSend} target="_blank" rel="noopener noreferrer">Send on WhatsApp <Icon name="wa" /></a>
              <a className="btn btn-ghost" href={emailSend}>Send by email</a>
            </div>
            <button className="btn btn-link" type="button" onClick={downloadCalendar}><Icon name="calendar" /> Add to calendar</button>
            <p className="dialog-note">If WhatsApp does not open, email us at <a href={`mailto:${site.email}`} style={{ color: 'var(--brand-dark)', textDecoration: 'underline' }}>{site.email}</a>.</p>
          </section>
        </form>
      </div>
    </Dialog>
  );
}