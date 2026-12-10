import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import Icon from '../components/Icon';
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
    text: 'We have not received the confirmation from DOKU yet. If you already paid, this can take a minute — refresh this page. If you have not paid yet, open the payment page again from your confirmation message.',
  },
  failed: {
    title: 'Payment not completed',
    tone: 'error',
    text: 'DOKU reported that the payment was not completed. No charge was taken. You can go back and try again with QRIS, Bank Transfer, Visa / Credit Card or Bitcoin.',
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

const METHOD_LABELS = {
  qris: 'QRIS',
  atm_bersama: 'Bank Transfer (Virtual Account)',
  card: 'Visa / Credit Card',
  bitcoin: 'Bitcoin',
};

const BITCOIN_PENDING = {
  title: 'Complete your Bitcoin payment',
  tone: 'pending',
  text: 'Your invoice is ready on the secure NOWPayments page. Your booking is confirmed automatically as soon as the transfer is confirmed on-chain.',
};

const TXID_RE = /^[0-9a-f]{64}$/i;

// 12 × 5s ≈ one minute of automatic checks. After that the guest gets a
// manual "Check again" button instead of an endless poll.
const MAX_POLLS = 12;

function btcAmount(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '—';
  return `${amount.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')} BTC`;
}

export default function PaymentResult() {
  const [params] = useSearchParams();
  const { currency, notify } = useApp();
  const orderId = params.get('order') || '';
  const [state, setState] = useState({ loading: true, payment: null, error: '' });
  const [polls, setPolls] = useState(0);
  const [checking, setChecking] = useState(false);
  const [txid, setTxid] = useState('');
  const [savingTxid, setSavingTxid] = useState(false);
  const [txidError, setTxidError] = useState('');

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

  const payment = state.payment;
  const isBitcoin = payment?.paymentMethod === 'bitcoin';

  // While the callback is still in flight, poll a few times — then stop so we
  // never hammer the status endpoint. The server itself throttles the upstream
  // check (DOKU and NOWPayments alike), so a poll here is only a cheap read.
  useEffect(() => {
    if (state.loading || state.error || !payment) return undefined;
    if (payment.status !== 'pending') return undefined;
    if (polls >= MAX_POLLS) return undefined;
    const timer = setTimeout(() => {
      setPolls((current) => current + 1);
      load();
    }, 5000);
    return () => clearTimeout(timer);
  }, [state, payment, load, polls]);

  const recheck = async () => {
    setChecking(true);
    setPolls(0);
    await load();
    setChecking(false);
  };

  const copy = async (value, message) => {
    try {
      await navigator.clipboard.writeText(value);
      notify(message || 'Copied.');
    } catch (error) {
      notify('Could not copy automatically. Select the text and copy it manually.', 'error');
    }
  };

  const submitTxid = async (event) => {
    event.preventDefault();
    setTxidError('');
    const value = txid.trim();
    if (!TXID_RE.test(value)) {
      setTxidError('Enter the 64-character Bitcoin transaction ID.');
      return;
    }
    setSavingTxid(true);
    try {
      const payload = await api.submitBitcoinTxid({ orderId, txid: value });
      setState((current) => ({ ...current, payment: payload.payment }));
      notify('Transaction ID saved. We will verify it on-chain.');
    } catch (error) {
      setTxidError(error.details?.[0]?.message || error.message || 'Could not save the transaction ID.');
    } finally {
      setSavingTxid(false);
    }
  };

  const info = payment
    ? payment.status === 'pending' && isBitcoin
      ? BITCOIN_PENDING
      : LABELS[payment.status] || LABELS.pending
    : null;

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
                <div className="summary-line"><span>DOKU reference</span><b>{payment.reference}</b></div>
              ) : null}
              <div className="summary-line">
                <span>Method</span>
                <b>{METHOD_LABELS[payment.paymentMethod] || payment.paymentMethod}</b>
              </div>
              {payment.channel ? (
                <div className="summary-line"><span>Channel</span><b>{payment.channel}</b></div>
              ) : null}
              {payment.cardMasked ? (
                <div className="summary-line"><span>Card</span><b>{payment.cardMasked}</b></div>
              ) : null}
              <div className="summary-line"><span>Amount</span><b>{formatMoney(payment.amount, currency)}</b></div>
              <div className="summary-line"><span>Status</span><b style={{ color: payment.status === 'paid' ? '#0E7C4A' : undefined }}>{payment.status}</b></div>
            </div>

            {isBitcoin && payment.npInvoiceUrl ? (
              <div className="btc-box">
                <h4><Icon name="bitcoin" /> Bitcoin invoice</h4>
                <p className="btc-note" style={{ marginTop: 0 }}>
                  Continue to the secure NOWPayments page to complete the transfer. Keep this page open
                  or return with the reference above — the status updates automatically.
                </p>
                <div style={{ marginTop: 16 }}>
                  <a className="btn btn-primary" href={payment.npInvoiceUrl} rel="noreferrer">
                    Continue to payment
                  </a>
                </div>
                {payment.npStatus ? (
                  <p className="btc-note">Gateway status: <b>{payment.npStatus}</b></p>
                ) : null}
              </div>
            ) : null}

            {/* Legacy manual invoice (rows created before NOWPayments). Kept so
                an old link still shows its address instead of a blank box. */}
            {isBitcoin && !payment.npInvoiceUrl && payment.bitcoinAddress ? (
              <div className="btc-box">
                <h4><Icon name="bitcoin" /> Bitcoin invoice</h4>
                <div className="btc-amount">
                  <small>Amount to send</small>
                  {btcAmount(payment.bitcoinAmount)}
                </div>

                <div className="btc-address">
                  <code>{payment.bitcoinAddress}</code>
                  <button
                    className="copy-btn"
                    type="button"
                    onClick={() => copy(payment.bitcoinAddress, 'Bitcoin address copied.')}
                  >
                    Copy
                  </button>
                </div>

                {payment.bitcoinUri ? (
                  <div style={{ marginTop: 12 }}>
                    <a className="btn btn-primary" href={payment.bitcoinUri}>Open in wallet</a>
                  </div>
                ) : null}

                <p className="btc-note">
                  Send the exact BTC amount shown — a different amount can delay confirmation.
                  {payment.expiresAt
                    ? ` The rate is locked until ${new Date(payment.expiresAt).toLocaleString('en-GB')}.`
                    : ' The rate is locked for this invoice.'}
                </p>

                {payment.status === 'pending' ? (
                  payment.btcTxid ? (
                    <p className="btc-ok">
                      Transaction ID saved: <code>{payment.btcTxid}</code>. We will confirm it on-chain.
                    </p>
                  ) : (
                    <form className="btc-form" onSubmit={submitTxid}>
                      <input
                        type="text"
                        placeholder="Bitcoin transaction ID (optional)"
                        value={txid}
                        onChange={(event) => setTxid(event.target.value)}
                        aria-label="Bitcoin transaction ID"
                      />
                      <button className="btn btn-ghost" type="submit" disabled={savingTxid}>
                        {savingTxid ? 'Saving…' : 'Submit txid'}
                      </button>
                    </form>
                  )
                ) : null}
                {txidError ? <p className="error" style={{ display: 'block', marginTop: 8 }}>{txidError}</p> : null}
              </div>
            ) : null}

            {payment.status === 'pending' && !isBitcoin ? (
              <p className="hint" style={{ marginTop: 16 }}>
                {polls >= MAX_POLLS
                  ? 'Automatic checks have stopped. Use the button below to check again.'
                  : 'Checking automatically for about a minute…'}
              </p>
            ) : null}
            {payment.status === 'pending' && isBitcoin ? (
              <p className="hint" style={{ marginTop: 16 }}>
                {polls >= MAX_POLLS
                  ? 'Automatic checks have stopped. Use the button below once you have paid.'
                  : 'Waiting for the Bitcoin network to confirm your transfer…'}
              </p>
            ) : null}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
              {payment.status === 'pending' ? (
                <button className="btn btn-primary" type="button" onClick={recheck} disabled={checking}>
                  {checking ? 'Checking…' : isBitcoin ? 'Refresh status' : 'Check again'}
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
