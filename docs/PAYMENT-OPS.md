# Payment Operations — Catatan Penting

> Dokumen ini mencatat apa yang **sudah** dan **belum** beres di integrasi pembayaran
> Duitku (QRIS + ATM Bersama), apa yang diubah pada hardening 013, dan cara
> memverifikasinya. Baca ini sebelum mengklaim "payment sudah beres" ke client.

Terakhir diperbarui: 2026-12-07

---

## 1. Ringkasan status

Audit terhadap 7 klaim pitch "integrasi payment beres":

| Klaim | Status | Bukti |
|---|---|---|
| Invoice / payment link otomatis dari form | ✅ Sudah | `BookingDialog.jsx` → `POST /api/payments` → redirect `paymentUrl` |
| Webhook diverifikasi + idempotency | ✅ Sudah, teruji | `verifyCallback` HMAC-SHA256 v2, cek amount, `paid` bersifat final, unique index `payments_merchant_order_id_key` |
| Order lunas masuk database rapi | ✅ Sudah (DB, bukan Google Sheet) | `payments`, `booking_requests` → `confirmed` + `paid_at`, `booking_status_history`, `audit_logs` |
| Notif WA/email otomatis saat order lunas | ✅ Setelah hardening | Sebelumnya hanya ke admin & menunggu cron harian. Sekarang ada notif ke **guest** dan dikirim segera setelah callback |
| Log + retry kalau webhook gagal | ✅ Setelah hardening | Tabel `webhook_logs` mencatat semua callback (accepted/rejected/duplicate). Retry notifikasi `attempts < 3` |
| Uang langsung ke akun gateway client | ✅ By design | Tidak ada rekening perantara |
| Google Sheet | ❌ Tidak ada | Tidak ada integrasi Sheets sama sekali. Perlu pekerjaan terpisah |

---

## 2. Yang diperbaiki di hardening ini

Migrasi: `server/db/migrations/013_payment_ops.sql` (`npm run db:migrate`).

### 2.1 Tabel `webhook_logs`

Sebelumnya callback yang **ditolak** (signature salah, order tidak dikenal, amount
mismatch) hanya masuk `console.error` dan hilang saat log Vercel rotasi — tidak ada
jejak untuk forensik. Sekarang **setiap** callback dicatat:

| `outcome` | Arti |
|---|---|
| `accepted` | Lolos verifikasi dan diterapkan |
| `duplicate` | Valid, tapi payment sudah `paid` → tidak ada perubahan |
| `rejected` | Signature salah / order tidak dikenal / amount mismatch |

Kolom: `provider`, `merchant_order_id`, `outcome`, `reason`, `payload` (jsonb), `ip`,
`created_at`. Penulisan bersifat *fire-and-forget* — gagal mencatat log tidak pernah
mengubah respons HTTP ke Duitku (`logWebhook()` di `server/routes/payments.js`).

> ⚠️ **`rejected` bukan berarti uang tidak masuk.** Kalau Duitku mengirim ulang
> callback yang sama dan signature kita benar, hasilnya `accepted`. Kalau `rejected`
> terus muncul untuk order yang user klaim sudah bayar, cek `reason` dulu — biasanya
> `DUITKU_API_KEY`/`DUITKU_MERCHANT_CODE` di server berbeda dari yang dipakai Duitku.

### 2.2 Kolom `payments.expires_at` + job expiry

Dulu payment yang tidak pernah dibayar **menggantung `pending` selamanya**, sehingga
halaman `/payment-result` menampilkan "pending" berhari-hari padahal transaksi sudah mati.

Sekarang:

- `expires_at` diisi saat transaksi dibuat (`now() + DUITKU_EXPIRY_MINUTES`).
- `expireStalePayments()` (di `server/lib/notifications.js`) mengubah `pending` yang
  lewat `expires_at` menjadi `expired`, lalu meng-queue email `payment_expired` ke guest.
- Idempoten: hanya menyentuh baris yang masih `pending` dan sudah lewat waktu.
- Dijalankan otomatis dari cron dispatch, dan bisa dipicu manual dari admin
  (`POST /api/admin/payments/expire-stale`).

### 2.3 Notifikasi konfirmasi ke **guest**, bukan cuma admin

Sebelumnya `booking_confirmed` hanya dikirim ke `site_settings.notify_email` /
`notify_whatsapp` — itu inbox **admin**, jadi customer tidak pernah dapat konfirmasi.

Sekarang, saat callback `paid` diterima:

- **Admin** tetap dapat `booking_confirmed` (tanda uang masuk).
- **Guest** dapat template baru `customer_payment_received` ke `booking.email` dan
  `booking.whatsapp`.
- Bisa dimatikan per-kanal lewat dua switch baru di **Admin → Settings → Customer
  confirmations**: `notify_customer_email`, `notify_customer_whatsapp` (default aktif).

### 2.4 Notifikasi terkirim segera setelah pembayaran

`vercel.json` tetap `0 3 * * *` (sekali sehari) karena **Vercel Hobby hanya
mengizinkan cron 1×/hari** — jadwal 15 menit membuat deploy gagal.

Sebagai gantinya, callback `paid` langsung memanggil `dispatchQueued(ids)` untuk
baris notifikasi yang baru dibuat, jadi guest dapat konfirmasi dalam hitungan detik.
Kalau pengiriman gagal (mis. `RESEND_API_KEY` kosong), baris tetap `queued` dan cron
harian / tombol **Dispatch** di admin akan mencoba ulang (`attempts < 3`).

> Kalau nanti pindah ke Vercel Pro, jadwal bisa dirapatkan ke `*/15 * * * *`.

### 2.5 Halaman admin **Payments**

Route baru `server/routes/admin/payments.js`, halaman `client/src/admin/pages/Payments.jsx`,
masuk menu **Operations → Payments** (role owner/manager).

| Endpoint | Fungsi |
|---|---|
| `GET /api/admin/payments` | Daftar payment + filter status/pencarian + total (collected/paid/pending/expired/failed) |
| `GET /api/admin/payments/webhooks` | Log callback terbaru, filter `outcome` |
| `GET /api/admin/payments/:id` | Detail + riwayat callback + payload tersimpan |
| `POST /api/admin/payments/:id/recheck` | Tanya status otoritatif ke Duitku, update lokal, tulis audit |
| `POST /api/admin/payments/expire-stale` | Jalankan sweep expiry manual |

`recheck` memetakan `statusCode`: `00` → `paid` (+ booking `confirmed`), `02` → `expired`.

---

## 3. Cara verifikasi

### 3.1 Cek cepat tanpa scan QR

```bash
cd server
npm run db:migrate   # pastikan 013 masuk
node --check routes/payments.js && node --check routes/admin/payments.js
```

Lalu di admin panel: **Payments** harus muncul, dan tab **Callback log** terisi setelah
ada callback.

### 3.2 Simulasi callback bertanda tangan (paling andal)

Butuh `DUITKU_API_KEY` **dan** `DUITKU_MERCHANT_CODE` yang sama dengan yang dipakai
Duitku. Signature v2:

```
HMAC_SHA256(apiKey, merchantCode + amount + merchantOrderId + reference
                    + paymentCode + resultCode + publisherOrderId)
```

Hasil uji lokal yang sudah dilakukan (kredensial uji `D0000`):

```
callback     -> 200 OK
payment: paid | booking: confirmed | paid_at: true
webhook log  -> [{"outcome":"accepted"}]
guest notif  -> email + whatsapp, template customer_payment_received
duplicate    -> 200 | outcome: duplicate
```

Kasus negatif yang juga lulus: signature salah → `400 Bad Signature` + tercatat
`rejected`; amount mismatch → `400 Amount Mismatch` + `rejected`; callback gagal yang
datang telat tidak menurunkan status `paid`.

> Catatan penting: `verifyCallback()` mengembalikan `false` bila
> `DUITKU_MERCHANT_CODE` kosong. Jadi uji callback di mesin lokal **wajib** menyuntik
> merchant code, mis. `DUITKU_MERCHANT_CODE=D0000 node ...`.

### 3.3 Kenapa tidak perlu scan e-wallet asli

QRIS dari Duitku **sandbox** tidak bisa dibayar dengan GoPay/OVO/DANA/ShopeePay asli —
issuer-nya milik sandbox, aplikasi asli akan menolak atau tidak pernah settlement.
Scan beneran baru relevan di **production**.

Urutan pengujian yang lazim dipakai:

1. **Simulasi callback** (wajib) — menguji signature, amount match, idempotensi, notifikasi.
2. **ATM Bersama demo page** — callback **asli** dari Duitku tanpa app. Buat payment
   `atm_bersama` → dapat `vaNumber` → bayar di
   `https://sandbox.duitku.com/payment/demo/demosuccesstransaction.aspx` → cek status.
   Ini memvalidasi bahwa Duitku benar-benar bisa menghubungi URL Vercel kita
   (HTTPS, whitelist IP, retry).
3. **Production nominal kecil (Rp 1.000–10.000)** sekali saat mau go-live, scan pakai
   e-wallet sendiri, lalu refund manual.
4. **APK staging Duitku** — lewati; ribet dan channel `SQ` (Nusapay) justru tidak aktif
   di project ini.

---

## 4. Yang masih perlu dikerjakan sebelum "terima beres"

| # | Item | Kenapa penting |
|---|---|---|
| 1 | Isi `RESEND_API_KEY` dan `FONNTE_TOKEN` di env produksi | Tanpa ini semua notifikasi (termasuk ke guest) hanya menumpuk `queued` dan tidak pernah terkirim |
| 2 | Set `CRON_SECRET` di Vercel | Tanpa secret, endpoint dispatch jatuh ke jalur admin-auth; cron Vercel tetap jalan, tapi sebaiknya di-set |
| 3 | Verifikasi `DUITKU_MERCHANT_CODE` produksi terdaftar di dashboard Duitku | Signature callback hanya valid bila merchant code + API key sama |
| 4 | Daftarkan callback URL `{APP_BASE_URL}/api/payments/callback` di portal Duitku | Kalau belum, tidak ada callback yang dikirim |
| 5 | Putuskan perlu Google Sheet atau tidak | Saat ini **tidak ada** integrasi Sheets sama sekali |

### Hal yang sengaja belum dibuat

- **Refund otomatis** — Duitku refund dilakukan manual lewat dashboard. Halaman admin
  hanya bisa `recheck` dan `expire`.
- **Rekonsiliasi harian** — belum ada job yang membandingkan semua payment `pending`
  dengan `checkTransaction`. Kalau perlu, tambahkan cron yang memanggil `recheck` massal
  (perhatikan rate limit Duitku: `transactionStatus` bisa memblokir merchant ~1 jam bila
  dipanggil terlalu sering — lihat throttle 2 menit di `/api/payments/status/:orderId`).
- **Google Sheets** — belum ada.

---

## 5. Peta file

| File | Peran |
|---|---|
| `server/lib/duitku.js` | `createTransaction`, `checkTransaction`, `verifyCallback`, `callbackSignature`, auto-fallback channel QRIS |
| `server/routes/payments.js` | Buat payment, callback + `logWebhook`, status polling |
| `server/lib/notifications.js` | Template, `dispatchQueued`, `queueReminders`, `expireStalePayments` |
| `server/routes/admin/payments.js` | API admin payments + webhook log + recheck |
| `server/routes/admin/notifications.js` | Cron dispatch (reminders + expiry + kirim) |
| `client/src/admin/pages/Payments.jsx` | Halaman admin Payments & Callback log |
| `server/db/migrations/013_payment_ops.sql` | `webhook_logs`, `payments.expires_at`, switch notif customer |
| `vercel.json` | Cron harian `0 3 * * *` (batas Vercel Hobby); konfirmasi guest dikirim langsung dari callback |

---

## 6. Catatan channel QRIS (kasus sebelumnya)

- `DUITKU_QRIS_METHOD=SQ` (Nusapay) **tidak aktif** di project Duitku ini, sehingga
  transaksi QRIS gagal. Kredensial merchant code + API key ternyata benar.
- Perbaikan: `resolvePaymentCode()` melakukan auto-fallback
  `SQ → SP (ShopeePay) → NQ (Nobu)`, dan `createTransaction` mengembalikan `paymentCode`
  + `fellBackFrom` supaya terlihat di log kalau fallback terjadi.
- Pembayaran QRIS sandbox yang berhasil: `CB-MXC2667Q47` (Rp 875.000) via **SP**.
- Jangan mengandalkan `SQ` selama channel itu belum diaktifkan di portal Duitku.
