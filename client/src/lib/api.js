const API_BASE = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/$/, '');

async function request(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const isJson = (response.headers.get('content-type') || '').includes('application/json');
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const error = new Error(payload?.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.details = payload?.details || [];
    // Stable tag from the server (e.g. PAYMENT_METHOD_UNAVAILABLE) so callers
    // can react without matching on the message text.
    error.code = payload?.code || null;
    throw error;
  }

  return payload;
}

export const api = {
  getContent: () => request('/content'),
  getTours: () => request('/tours'),
  getAvailability: (tourId, date) =>
    request(`/availability?tourId=${encodeURIComponent(tourId)}&date=${encodeURIComponent(date)}`),
  getAvailabilityRange: (tourId, from, to) =>
    request(
      `/availability/range?tourId=${encodeURIComponent(tourId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    ),
  createBooking: (data) =>
    request('/bookings', { method: 'POST', body: JSON.stringify(data) }),
  createPayment: (data) =>
    request('/payments', { method: 'POST', body: JSON.stringify(data) }),
  // Which methods the booking form may offer. Hides channels DOKU disabled or
  // an admin switched off, plus Bitcoin when no wallet address is configured.
  getPaymentMethods: () => request('/payments/methods'),
  getPaymentStatus: (orderId) =>
    request(`/payments/status/${encodeURIComponent(orderId)}`),
  submitBitcoinTxid: (data) =>
    request('/payments/bitcoin/txid', { method: 'POST', body: JSON.stringify(data) }),
  createContactMessage: (data) =>
    request('/contact', { method: 'POST', body: JSON.stringify(data) }),
};

export default api;