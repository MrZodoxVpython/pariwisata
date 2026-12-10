import { useEffect, useState } from 'react';
import adminApi from '../api';
import PageHeader from '../components/PageHeader';
import DataTable from '../components/DataTable';
import StatusBadge from '../components/StatusBadge';
import StatCard from '../components/StatCard';
import Modal from '../components/Modal';
import { formatMoney } from '../../lib/format';

const STATUSES = ['', 'pending', 'paid', 'failed', 'expired', 'cancelled'];
const OUTCOMES = ['', 'accepted', 'rejected', 'duplicate'];
const SHEET_STATUSES = ['', 'queued', 'sent', 'failed', 'skipped'];

const METHOD_LABELS = {
  qris: 'QRIS',
  atm_bersama: 'Bank Transfer (Virtual Account)',
  card: 'Visa / Credit Card',
  bitcoin: 'Bitcoin',
};

function methodLabel(method) {
  return METHOD_LABELS[method] || method || '—';
}

/** Format a BTC amount without trailing zeros. */
function btc(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return '—';
  return `${amount.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')} BTC`;
}

function SheetTable({ rows, loading, onResend }) {
  return (
    <DataTable
      loading={loading}
      rows={rows}
      empty="No sheet exports yet. They appear here once a payment is paid."
      columns={[
        { key: 'createdAt', label: 'Queued', render: (value) => new Date(value).toLocaleString('en-GB') },
        { key: 'merchantOrderId', label: 'Order' },
        { key: 'status', label: 'Status', render: (value) => <StatusBadge status={value} /> },
        { key: 'attempts', label: 'Tries' },
        { key: 'error', label: 'Error', render: (value) => <span className="admin-clamp">{value || '—'}</span> },
        {
          key: 'id',
          label: 'Actions',
          render: (_, row) => (
            <button
              type="button"
              className="admin-btn ghost sm"
              onClick={(event) => {
                event.stopPropagation();
                onResend(row);
              }}
            >
              Resend
            </button>
          ),
        },
      ]}
    />
  );
}

function LogTable({ webhooks, loading }) {
  return (
    <DataTable
      loading={loading}
      rows={webhooks}
      empty="No callbacks recorded yet."
      columns={[
        { key: 'createdAt', label: 'When', render: (value) => new Date(value).toLocaleString('en-GB') },
        { key: 'merchantOrderId', label: 'Order' },
        { key: 'outcome', label: 'Outcome', render: (value) => <StatusBadge status={value} /> },
        { key: 'reason', label: 'Reason', render: (value) => <span className="admin-clamp">{value || '—'}</span> },
        { key: 'ip', label: 'IP', render: (value) => <span className="admin-clamp">{value || '—'}</span> },
      ]}
    />
  );
}

export default function Payments() {
  const [tab, setTab] = useState('payments');
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState(null);
  const [webhooks, setWebhooks] = useState([]);
  const [status, setStatus] = useState('');
  const [outcome, setOutcome] = useState('');
  const [term, setTerm] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState(null);
  const [sheetExports, setSheetExports] = useState([]);
  const [sheetStatus, setSheetStatus] = useState('');
  const [sheetConfigured, setSheetConfigured] = useState(null);

  const loadPayments = () => {
    setLoading(true);
    const search = new URLSearchParams({ limit: '100' });
    if (status) search.set('status', status);
    if (term) search.set('q', term);
    adminApi
      .get(`/payments?${search.toString()}`)
      .then((payload) => {
        setRows(payload.payments || []);
        setTotals(payload.totals || null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  const loadWebhooks = () => {
    setLoading(true);
    const search = new URLSearchParams({ limit: '100' });
    if (outcome) search.set('outcome', outcome);
    if (term) search.set('q', term);
    adminApi
      .get(`/payments/webhooks?${search.toString()}`)
      .then((payload) => setWebhooks(payload.webhooks || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  const loadSheetExports = () => {
    setLoading(true);
    const search = new URLSearchParams({ limit: '100' });
    if (sheetStatus) search.set('status', sheetStatus);
    adminApi
      .get(`/payments/sheet-exports?${search.toString()}`)
      .then((payload) => {
        setSheetExports(payload.exports || []);
        setSheetConfigured(payload.configured);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  };

  const refreshCurrent = () => {
    if (tab === 'payments') loadPayments();
    else if (tab === 'webhooks') loadWebhooks();
    else loadSheetExports();
  };

  useEffect(() => {
    if (tab === 'payments') loadPayments();
    else if (tab === 'webhooks') loadWebhooks();
    else loadSheetExports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, status, outcome, sheetStatus]);

  const recheck = async (row) => {
    setError('');
    setNotice('');
    try {
      const payload = await adminApi.post(`/payments/${row.id}/recheck`);
      setNotice(
        payload.changed
          ? `Status updated to ${payload.payment.status}.`
          : `No change. DOKU reports: ${payload.remote?.status || 'unchanged'}.`
      );
      loadPayments();
    } catch (err) {
      setError(err.message);
    }
  };

  const expireStale = async () => {
    setError('');
    setNotice('');
    try {
      const payload = await adminApi.post('/payments/expire-stale');
      setNotice(`${payload.expired} pending payment(s) marked expired.`);
      loadPayments();
    } catch (err) {
      setError(err.message);
    }
  };

  // Bitcoin is settled outside any gateway, so the only way to confirm the
  // transfer is on-chain is this manual action.
  const markPaid = async (row) => {
    setError('');
    setNotice('');
    const txid = row.btcTxid || '';
    const label = row.merchantOrderId || row.id;
    if (!window.confirm(`Mark ${label} as paid? This confirms the booking and notifies the guest.`)) return;
    try {
      const payload = await adminApi.post(`/payments/${row.id}/mark-paid`, { txid: txid || undefined });
      setNotice(
        payload.changed
          ? `Payment ${label} marked paid.`
          : `Payment ${label} was already paid.`
      );
      setDetail((current) =>
        current && current.payment?.id === row.id
          ? { ...current, payment: payload.payment }
          : current
      );
      loadPayments();
    } catch (err) {
      setError(err.message);
    }
  };

  const openDetail = async (row) => {
    try {
      const payload = await adminApi.get(`/payments/${row.id}`);
      setDetail(payload);
    } catch (err) {
      setError(err.message);
    }
  };

  const resendSheet = async (row) => {
    setError('');
    setNotice('');
    try {
      const payload = await adminApi.post(`/payments/sheet-exports/${row.id}/resend`);
      setNotice(
        payload.export.status === 'sent'
          ? `Row ${row.merchantOrderId} pushed to the spreadsheet.`
          : `Resend failed: ${payload.export.error || 'unknown error'}`
      );
      loadSheetExports();
    } catch (err) {
      setError(err.message);
    }
  };

  const dispatchSheets = async () => {
    setError('');
    setNotice('');
    try {
      const payload = await adminApi.post('/payments/sheet-exports/dispatch');
      setNotice(`${payload.sent} row(s) sent, ${payload.failed} failed.`);
      loadSheetExports();
    } catch (err) {
      setError(err.message);
    }
  };

  const testSheets = async () => {
    setError('');
    setNotice('');
    try {
      const payload = await adminApi.post('/payments/sheet-exports/test');
      if (payload.ok) setNotice(payload.message || 'Connected.');
      else setError(payload.message || 'Connection failed.');
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="DOKU transactions and the raw callback log. Recheck asks DOKU for the authoritative status when a callback never arrived."
        actions={
          <>
            <button type="button" className="admin-btn ghost" onClick={refreshCurrent}>
              Refresh
            </button>
            {tab === 'sheet' ? (
              <>
                <button type="button" className="admin-btn ghost" onClick={testSheets}>Test connection</button>
                <button type="button" className="admin-btn ghost" onClick={dispatchSheets}>Dispatch queue</button>
              </>
            ) : (
              <button type="button" className="admin-btn ghost" onClick={expireStale}>Expire stale</button>
            )}
          </>
        }
      />

      {error ? <p className="admin-error">{error}</p> : null}
      {notice ? <p className="admin-success">{notice}</p> : null}

      <div className="admin-filters">
        <button type="button" className={`admin-btn sm ${tab === 'payments' ? 'primary' : 'ghost'}`} onClick={() => setTab('payments')}>
          Payments
        </button>
        <button type="button" className={`admin-btn sm ${tab === 'webhooks' ? 'primary' : 'ghost'}`} onClick={() => setTab('webhooks')}>
          Callback log
        </button>
        <button type="button" className={`admin-btn sm ${tab === 'sheet' ? 'primary' : 'ghost'}`} onClick={() => setTab('sheet')}>
          Sheet sync
        </button>
        {tab !== 'sheet' ? (
          <input
            placeholder="Search order, name or tour"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            onKeyDown={(event) => (event.key === 'Enter' ? (tab === 'payments' ? loadPayments() : loadWebhooks()) : null)}
          />
        ) : null}
        {tab === 'payments' ? (
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUSES.map((value) => (
              <option key={value} value={value}>{value ? value : 'All statuses'}</option>
            ))}
          </select>
        ) : tab === 'webhooks' ? (
          <select value={outcome} onChange={(event) => setOutcome(event.target.value)}>
            {OUTCOMES.map((value) => (
              <option key={value} value={value}>{value ? value : 'All outcomes'}</option>
            ))}
          </select>
        ) : (
          <select value={sheetStatus} onChange={(event) => setSheetStatus(event.target.value)}>
            {SHEET_STATUSES.map((value) => (
              <option key={value} value={value}>{value ? value : 'All statuses'}</option>
            ))}
          </select>
        )}
      </div>

      {tab === 'sheet' && sheetConfigured === false ? (
        <p className="admin-error">
          Google Sheet is not configured. Set <code>SHEET_WEBHOOK_URL</code> and <code>SHEET_WEBHOOK_SECRET</code> in the
          server environment, then redeploy.
        </p>
      ) : null}

      {tab === 'payments' && totals ? (
        <div className="admin-stats">
          <StatCard label="Collected" value={formatMoney(totals.paidTotal)} />
          <StatCard label="Paid" value={totals.paidCount} />
          <StatCard label="Pending" value={totals.pendingCount} />
          <StatCard label="Expired" value={totals.expiredCount} />
          <StatCard label="Failed" value={totals.failedCount} />
        </div>
      ) : null}

      <div className="admin-panel flush">
        {tab === 'payments' ? (
          <DataTable
            loading={loading}
            rows={rows}
            empty="No payments yet."
            onRowClick={openDetail}
            columns={[
              { key: 'createdAt', label: 'Created', render: (value) => new Date(value).toLocaleString('en-GB') },
              { key: 'merchantOrderId', label: 'Order' },
              { key: 'bookingName', label: 'Guest' },
              { key: 'bookingTour', label: 'Tour' },
              { key: 'amount', label: 'Amount', render: (value) => formatMoney(value) },
              { key: 'paymentMethod', label: 'Method', render: (value) => methodLabel(value) },
              { key: 'status', label: 'Status', render: (value) => <StatusBadge status={value} /> },
              {
                key: 'id',
                label: 'Actions',
                render: (_, row) =>
                  row.paymentMethod === 'bitcoin' && row.status !== 'paid' ? (
                    <>
                      <button
                        type="button"
                        className="admin-btn ghost sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          recheck(row);
                        }}
                      >
                        Recheck
                      </button>{' '}
                      <button
                        type="button"
                        className="admin-btn sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          markPaid(row);
                        }}
                      >
                        Mark paid
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="admin-btn ghost sm"
                      onClick={(event) => {
                        event.stopPropagation();
                        recheck(row);
                      }}
                    >
                      Recheck
                    </button>
                  ),
              },
            ]}
          />
        ) : tab === 'webhooks' ? (
          <LogTable webhooks={webhooks} loading={loading} />
        ) : (
          <SheetTable rows={sheetExports} loading={loading} onResend={resendSheet} />
        )}
      </div>

      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title="Payment detail"
        wide
        footer={<button type="button" className="admin-btn ghost" onClick={() => setDetail(null)}>Close</button>}
      >
        {detail ? (
          <div className="admin-form">
            <p><strong>Order:</strong> {detail.payment.merchantOrderId}</p>
            <p><strong>Reference:</strong> {detail.payment.reference || '—'}</p>
            <p><strong>Amount:</strong> {formatMoney(detail.payment.amount)}</p>
            <p><strong>Method:</strong> {methodLabel(detail.payment.paymentMethod)}</p>
            <p><strong>Status:</strong> <StatusBadge status={detail.payment.status} /></p>
            {detail.payment.channel ? (
              <p><strong>Channel:</strong> <code className="admin-code">{detail.payment.channel}</code></p>
            ) : null}
            {detail.payment.cardMasked ? (
              <p><strong>Card:</strong> <code className="admin-code">{detail.payment.cardMasked}</code></p>
            ) : null}
            <p><strong>Guest:</strong> {detail.payment.bookingName || '—'} · {detail.payment.bookingTour || '—'}</p>
            <p><strong>Booking status:</strong> {detail.payment.bookingStatus || '—'}</p>

            {/* Bitcoin: NOWPayments issues the invoice and reports its status.
                The legacy manual fields stay visible for old rows, and Mark paid
                remains available as a manual override. */}
            {detail.payment.paymentMethod === 'bitcoin' ? (
              <>
                {detail.payment.npInvoiceUrl ? (
                  <p>
                    <strong>NOWPayments invoice:</strong>{' '}
                    <a href={detail.payment.npInvoiceUrl} target="_blank" rel="noreferrer">
                      open invoice
                    </a>
                    {detail.payment.npStatus ? (
                      <span className="admin-muted"> (gateway status: {detail.payment.npStatus})</span>
                    ) : null}
                  </p>
                ) : null}
                {detail.payment.npPaymentId ? (
                  <p>
                    <strong>NOWPayments payment id:</strong>{' '}
                    <code className="admin-code">{detail.payment.npPaymentId}</code>
                  </p>
                ) : null}
                {detail.payment.npPayAddress ? (
                  <p>
                    <strong>BTC address:</strong>{' '}
                    <code className="admin-code">{detail.payment.npPayAddress}</code>
                  </p>
                ) : null}
                {detail.payment.npPayAmount ? (
                  <p>
                    <strong>BTC amount:</strong> <code className="admin-code">{btc(detail.payment.npPayAmount)}</code>
                  </p>
                ) : null}

                {detail.payment.bitcoinAmount ? (
                  <p>
                    <strong>Legacy BTC amount:</strong>{' '}
                    <code className="admin-code">{btc(detail.payment.bitcoinAmount)}</code>
                    {detail.payment.bitcoinRate ? (
                      <span className="admin-muted"> (rate {formatMoney(detail.payment.bitcoinRate)} / BTC)</span>
                    ) : null}
                  </p>
                ) : null}
                {detail.payment.bitcoinAddress ? (
                  <p>
                    <strong>Legacy BTC address:</strong>{' '}
                    <code className="admin-code">{detail.payment.bitcoinAddress}</code>
                  </p>
                ) : null}
                <p>
                  <strong>Guest txid:</strong>{' '}
                  {detail.payment.btcTxid ? (
                    <code className="admin-code admin-clamp">{detail.payment.btcTxid}</code>
                  ) : (
                    <span className="admin-muted">not submitted</span>
                  )}
                </p>
                {detail.payment.status !== 'paid' ? (
                  <>
                    <button type="button" className="admin-btn ghost" onClick={() => recheck(detail.payment)}>
                      Recheck NOWPayments
                    </button>{' '}
                    <button type="button" className="admin-btn" onClick={() => markPaid(detail.payment)}>
                      Mark paid
                    </button>
                  </>
                ) : null}
              </>
            ) : null}

            {/* The VA number and the DOKU link are the only way to settle a
                sandbox transaction by hand, so they must be visible here. */}
            {detail.payment.vaNumber ? (
              <p>
                <strong>Virtual account:</strong>{' '}
                <code className="admin-code">{detail.payment.vaNumber}</code>
              </p>
            ) : null}
            {detail.payment.paymentUrl ? (
              <p>
                <strong>DOKU page:</strong>{' '}
                <a href={detail.payment.paymentUrl} target="_blank" rel="noreferrer">
                  open payment page
                </a>
              </p>
            ) : null}
            {detail.payment.qrString ? (
              <p>
                <strong>QRIS payload:</strong>{' '}
                <code className="admin-code admin-clamp">{detail.payment.qrString}</code>
              </p>
            ) : null}
            {detail.payment.expiresAt ? (
              <p><strong>Expires:</strong> {new Date(detail.payment.expiresAt).toLocaleString('en-GB')}</p>
            ) : null}

            <h3>Callback history</h3>
            <LogTable webhooks={detail.webhooks || []} loading={false} />
            <h3>Stored callback payload</h3>
            <pre className="admin-pre">{detail.callbackPayload ? JSON.stringify(detail.callbackPayload, null, 2) : 'No payload stored.'}</pre>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
