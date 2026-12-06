import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import { formatMoney } from '../lib/format';
import { useApp } from '../context/AppContext';

const LABELS = {
  paid: {
    title: 'Payment received',
    tone: 'success',
    text: 'Thank you — your payment is confirmed and your booking is locked in. We will contact you on WhatsApp with the start time and pickup details.',
  },
  pending: {
    title: 'Payment pending',
    tone: 'pending',
    text: 'We have not received the confirmation from Duitku yet. If you already paid, this can take a minute — refresh this page. If you have not paid yet, open the payment page again from your confirmation message.',
  },
  failed: {
    title: 'Payment not completed',
    tone: 'error',
    text: 'Duitku reported that the payment was not completed. No charge was taken. You can go back and try again with QRIS or ATM Bersama.',
  },
  expired: {
    title: 'Payment expired',
    tone: 'error',
    text: 'The payment window closed before the transaction was completed. No charge was taken. You can start a new payment from the booking form.',
  },
  cancelled: {
    title: 'Payment cancelled',
    tone: 'error',
    text: 'This payment was cancelled before it was completed. No charge was taken. You can start a new payment from the booking form.',
  },
};

// 12 × 5s ≈ one minute of automatic checks. After that the guest gets a
// manual "Check again" button instead of an endless poll.
const MAX_POLLS = 12;

export default function PaymentResult() {
  const [params] = useSearchParams();
  const { currency } = useApp();
  const orderId = params.get('order') || '';
  const [state, setState] = useState({ loading: true, payment: null, error: '' });
  const [polls, setPolls] = useState(0);
  const [checking, setChecking] = useState(false);

  const load = useMemo(
    () => async () => {
      if (!orderId) {
        setState({ loading: false, payment: null, error: 'No payment reference was provided.' });
        return;
      }
      try {
        const payload = await api.getPaymentStatus(orderId);
        setState({ loading: false, payment: payload.payment, error: '' });
      } catch (error) {
        setState({ loading: false, payment: null, error: error.message || 'Could not load this payment.' });
      }
    },
    [orderId]
  );

  useEffect(() => {
    setPolls(0);
    load();
  }, [load]);

  // While the callback is still in flight, poll a few times — then stop so we
  // never hammer the status endpoint (Duitku rate-limits it).
  useEffect(() => {
    if (state.loading || state.error || !state.payment) return undefined;
    if (state.payment.status !== 'pending') return undefined;
    if (polls >= MAX_POLLS) return undefined;
    const timer = setTimeout(() => {
      setPolls((current) => current + 1);
      load();
    }, 5000);
    return () => clearTimeout(timer);
  }, [state, load, polls]);

  const recheck = async () => {
    setChecking(true);
    setPolls(0);
    await load();
    setChecking(false);
  };

  const payment = state.payment;
  const info = payment ? LABELS[payment.status] || LABELS.pending : null;

  return (
    <section className="page-section" style={{ minHeight: '65vh' }}>
      <div className="wrap" style={{ maxWidth: 720 }}>
        <span className="kicker">Payment result</span>

        {state.loading ? (
          <>
            <h1 style={{ fontSize: 30 }}>Checking your payment…</h1>
            <p className="muted">This usually takes a second.</p>
          </>
        ) : state.error ? (
          <>
            <h1 style={{ fontSize: 30 }}>We could not find that payment</h1>
            <p className="muted" style={{ marginBottom: 20 }}>{state.error}</p>
            <Link className="btn btn-primary" to="/contact">Contact us</Link>
          </>
        ) : (
          <>
            <h1 style={{ fontSize: 30 }}>{info.title}</h1>
            <p className="muted" style={{ marginBottom: 24, maxWidth: 560 }}>{info.text}</p>

            <div className="summary-card" style={{ maxWidth: 480 }}>
              <div className="summary-line"><span>Reference</span><b>{payment.merchantOrderId}</b></div>
              {payment.reference ? (
                <div className="summary-line"><span>Duitku reference</span><b>{payment.reference}</b></div>
              ) : null}
              <div className="summary-line"><span>Method</span><b>{payment.paymentMethod === 'qris' ? 'QRIS' : 'ATM Bersama'}</b></div>
              <div className="summary-line"><span>Amount</span><b>{formatMoney(payment.amount, currency)}</b></div>
              <div className="summary-line"><span>Status</span><b style={{ color: payment.status === 'paid' ? '#0E7C4A' : undefined }}>{payment.status}</b></div>
            </div>

            {payment.status === 'pending' ? (
              <p className="hint" style={{ marginTop: 16 }}>
                {polls >= MAX_POLLS
                  ? 'Automatic checks have stopped. Use the button below to check again.'
                  : 'Checking automatically for about a minute…'}
              </p>
            ) : null}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
              {payment.status === 'pending' ? (
                <button className="btn btn-primary" type="button" onClick={recheck} disabled={checking}>
                  {checking ? 'Checking…' : 'Check again'}
                </button>
              ) : null}
              <Link className="btn btn-ghost" to="/">Back to home</Link>
              <Link className="btn btn-ghost" to="/contact">Message the team</Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
