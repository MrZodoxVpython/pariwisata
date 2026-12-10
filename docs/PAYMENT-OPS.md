# Payment Operations — Catatan Penting

> Dokumen ini mencatat apa yang **sudah** dan **belum** beres di integrasi pembayaran
> DOKU (QRIS + Virtual Account + Credit Card), apa yang diubah pada hardening 013, dan
> cara memverifikasinya. Baca ini sebelum mengklaim "payment sudah beres" ke client.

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
| Google Sheet | ✅ Kode siap, tinggal deploy | Antrian `sheet_exports` + `server/lib/sheets.js` + `docs/google-apps-script/Code.gs`. Belum aktif sampai Web App di-deploy dan env diisi — lihat §8 |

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
mengubah respons HTTP ke DOKU (`logWebhook()` di `server/routes/payments.js`).

> ⚠️ **`rejected` bukan berarti uang tidak masuk.** Kalau DOKU mengirim ulang
> notifikasi yang sama dan signature kita benar, hasilnya `accepted`. Kalau `rejected`
> terus muncul untuk order yang user klaim sudah bayar, cek `reason` dulu — biasanya
> `DOKU_SECRET_KEY`/`DOKU_CLIENT_ID` di server berbeda dari yang dipakai DOKU.

### 2.2 Kolom `payments.expires_at` + job expiry

Dulu payment yang tidak pernah dibayar **menggantung `pending` selamanya**, sehingga
halaman `/payment-result` menampilkan "pending" berhari-hari padahal transaksi sudah mati.

Sekarang:

- `expires_at` diisi saat transaksi dibuat (`now() + DOKU_EXPIRY_MINUTES`, atau dari
  `payment.expired_date` yang dikembalikan DOKU).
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
| `POST /api/admin/payments/:id/recheck` | Tanya status otoritatif ke DOKU atau NOWPayments, update lokal, tulis audit |
| `POST /api/admin/payments/:id/mark-paid` | Konfirmasi manual invoice Bitcoin: `paid` + booking `confirmed` + notifikasi + Sheet |
| `POST /api/admin/payments/expire-stale` | Jalankan sweep expiry manual |

`recheck` memetakan `transaction.status`: `SUCCESS` → `paid` (+ booking `confirmed`),
`FAILED` → `failed`, `EXPIRED`/`TIMEOUT` → `expired`, `PENDING`/`REDIRECT` → tetap `pending`.

### 2.6 Bitcoin — hosted invoice via NOWPayments

DOKU tidak punya channel Bitcoin, jadi Bitcoin diselesaikan lewat **NOWPayments**:
server membuat hosted invoice (harga IDR, pembayaran BTC) dan NOWPayments memanggil
IPN kita saat transfer terkonfirmasi on-chain. Alur manual lama (alamat statis +
txid + **Mark paid**) tidak lagi membuat invoice.

- Migrasi `016_bitcoin_payments.sql` (warisan) menambah `bitcoin_address`,
  `bitcoin_amount`, `bitcoin_rate`, `btc_txid`. Migrasi `022_nowpayments.sql`
  menambah `np_invoice_id`, `np_invoice_url`, `np_payment_id`, `np_status`,
  `np_pay_address`, `np_pay_amount`, `np_pay_currency`, plus unique index parsial
  pada `np_payment_id`.
- `POST /api/payments` `{ method: "bitcoin" }` → `POST /v1/invoice`
  (`price_currency: idr`, `pay_currency: btc`). Baris disimpan dengan
  `provider = 'nowpayments'` dan `payment_url = np_invoice_url`.
- `POST /api/payments/nowpayments/callback` memverifikasi `x-nowpayments-sig`
  (HMAC-SHA512 atas body dengan key diurutkan rekursif) lewat `req.rawBody`.
  `finished` ⇒ `paid` + booking `confirmed` + notifikasi + Sheet. `partially_paid`
  tetap `pending`.
- `GET /api/payments/status/:orderId` ikut mem-poll NOWPayments (throttle 2 menit)
  bila callback belum datang; `POST /api/admin/payments/:id/recheck` melakukan hal
  yang sama secara manual.
- **Mark paid** tetap tersedia sebagai override manual (mis. refund/keputusan bisnis).
- Efek samping `paid` tetap dipusatkan di `server/lib/paymentConfirm.js`
  (`notifyPaidBooking`), dipakai bersama callback DOKU, recheck admin, dan Mark paid.

> Alur lengkap, signature, pemetaan status, dan troubleshooting:
> [`PROVIDERS.md` §5b](PROVIDERS.md#5b-bitcoin--hosted-invoice-via-nowpayments).

### 2.7 Channel DOKU mati: pesan jelas + metode yang mati tidak ditawarkan

Gejala yang memicu ini: guest memilih QRIS atau kartu, lalu melihat teks mentah
`DOKU HTTP 400: PAYMENT CHANNEL IS INACTIVE` di form booking. Itu balasan
**setelah** signature diterima, artinya kredensial benar dan masalahnya ada di
aktivasi channel pada akun merchant — bukan bug payload. Guest tidak bisa
memperbaikinya, jadi dua hal diubah:

1. **Error dipetakan.** `server/routes/payments.js` mengenali
   `PAYMENT CHANNEL IS INACTIVE` (lewat `isChannelInactiveError()` di
   `server/lib/doku.js`) dan membalas
   `503 { code: "PAYMENT_METHOD_UNAVAILABLE", error: "Metode pembayaran ini sedang tidak tersedia…" }`.
   Teks asli DOKU tetap masuk log server. `httpError()` sekarang menerima `code`,
   dan global error handler meneruskan `code` + `details` untuk error yang
   sengaja dibuka (`expose`), sehingga detail tetap sampai ke klien walau 5xx.
2. **Metode mati disembunyikan.** Migrasi `021_payment_method_toggles.sql`
   menambah `pay_qris_enabled`, `pay_va_enabled`, `pay_card_enabled` di
   `site_settings`, dapat diubah dari **Site settings → Payment methods**.
   `GET /api/payments/methods` menggabungkan saklar itu dengan status
   konfigurasi gateway, dan `BookingDialog.jsx` hanya merender metode yang
   `enabled`. `POST /api/payments` memeriksa daftar yang sama, jadi tab lama
   yang masih menampilkan metode nonaktif ikut ditolak dengan `503` yang sama.

| Kolom / field | Peran |
|---|---|
| `site_settings.pay_qris_enabled` | Tampilkan QRIS |
| `site_settings.pay_va_enabled` | Tampilkan Bank Transfer (Virtual Account) |
| `site_settings.pay_card_enabled` | Tampilkan Visa / Credit Card |
| `GET /api/payments/methods` | `{ methods: { qris: { enabled, reason } … } }`, `no-store` |

`reason` = `gateway_not_configured` (kredensial DOKU kosong, atau
`NOWPAYMENTS_API_KEY` kosong untuk Bitcoin) atau `disabled_by_admin`. Bitcoin
tidak punya saklar admin: ia hilang sendiri selama `NOWPAYMENTS_API_KEY` kosong.

> Ini mitigasi, bukan perbaikan akar masalah. Channel tetap harus diaktifkan di
> DOKU Back Office; saklar hanya menghentikan guest melihat kegagalan yang tidak
> bisa mereka hindari.

---

## 3. Cara verifikasi

### 3.1 Cek cepat tanpa scan QR

```bash
cd server
npm run db:migrate   # pastikan 013 dan 020 masuk
node --check routes/payments.js && node --check routes/admin/payments.js
node scripts/probe-doku.mjs   # opsional: cek kredensial DOKU + environment
```

Untuk deployment yang sedang jalan (tanpa akses shell), panggil endpoint admin
yang read-only — ia menandatangani `GET /orders/v1/status/<synthetic>` dan tidak
membuat order:

```bash
curl -s -H "Authorization: Bearer <admin-jwt>" \
  https://<domain>/api/admin/payments/doku-probe | jq .probe
```

`status: 404` berarti kredensial diterima; `invalid_signature` berarti Client-Id
dikenal tetapi Secret Key tidak cocok; `invalid_client_id` berarti Client-Id
tidak terdaftar di environment itu.

Lalu di admin panel: **Payments** harus muncul, dan tab **Callback log** terisi setelah
ada callback. `/api/health` → `payments.schema.ready` harus `true`; kalau `false`,
salah satu migrasi kolom pembayaran belum jalan (`020` untuk DOKU, `022` untuk
Bitcoin) dan pembayaran lewat jalur itu akan 500. Field `missing` menyebut
kolomnya.

### 3.2 Simulasi callback bertanda tangan (paling andal)

Butuh `DOKU_SECRET_KEY` **dan** `DOKU_CLIENT_ID` yang sama dengan yang dipakai
DOKU. Signature:

```
digest    = base64(sha256(rawJsonBody))
stringToSign =
  "Client-Id:<id>\nRequest-Id:<uuid>\nRequest-Timestamp:<iso8601>\n"
  "Request-Target:<path>\nDigest:<digest>"
signature = "HMACSHA256=" + base64(hmacSha256(stringToSign, secretKey))
```

Hasil uji lokal (kredensial uji):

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

> Catatan penting: `verifyNotification()` mengembalikan `false` bila
> `DOKU_SECRET_KEY` kosong. Jadi uji callback di mesin lokal **wajib** menyuntik
> secret key, mis. `DOKU_SECRET_KEY=test-secret node ...`.

### 3.3 Kenapa tidak perlu scan e-wallet asli

QRIS dari DOKU **sandbox** tidak bisa dibayar dengan GoPay/OVO/DANA/ShopeePay asli —
issuer-nya milik sandbox, aplikasi asli akan menolak atau tidak pernah settlement.
Scan beneran baru relevan di **production**.

Urutan pengujian yang lazim dipakai:

1. **Simulasi callback** (wajib) — menguji signature, amount match, idempotensi, notifikasi.
2. **Halaman checkout DOKU sandbox** — notifikasi **asli** dari DOKU tanpa app. Buat
   payment `atm_bersama` atau `qris` → buka `paymentUrl` → selesaikan lewat simulator di
   halaman itu → cek status. Ini memvalidasi bahwa DOKU benar-benar bisa menghubungi URL
   Vercel kita (HTTPS, retry).
3. **Production nominal kecil (Rp 1.000–10.000)** sekali saat mau go-live, scan pakai
   e-wallet sendiri, lalu refund manual.

---

## 4. Yang masih perlu dikerjakan sebelum "terima beres"

| # | Item | Kenapa penting |
|---|---|---|
| 1 | Isi `RESEND_API_KEY` dan `FONNTE_TOKEN` di env produksi | Tanpa ini semua notifikasi (termasuk ke guest) hanya menumpuk `queued` dan tidak pernah terkirim. `FONNTE_TOKEN` opsional — lihat §7 |
| 2 | Set `CRON_SECRET` di Vercel | Tanpa secret, endpoint dispatch jatuh ke jalur admin-auth → cron harian kena 401 |
| 3 | Verifikasi `DOKU_CLIENT_ID` produksi terdaftar di Back Office DOKU | Signature hanya valid bila Client-Id + Secret Key sama |
| 4 | Daftarkan notification URL `{APP_BASE_URL}/api/payments/callback` di Back Office DOKU | Kalau belum, tidak ada notifikasi yang dikirim (checkout juga mengirim `override_notification_url`) |
| 5 | Deploy `Code.gs` + set `SHEET_WEBHOOK_URL` / `SHEET_WEBHOOK_SECRET` | Kode integrasi Sheets **sudah ada** (§8), tapi belum aktif sampai Web App di-deploy dan env diisi |

### Hal yang sengaja belum dibuat

- **Refund otomatis** — DOKU refund dilakukan manual lewat Back Office. Halaman admin
  hanya bisa `recheck` dan `expire`.
- **Rekonsiliasi harian** — belum ada job yang membandingkan semua payment `pending`
  dengan `checkTransaction`. Kalau perlu, tambahkan cron yang memanggil `recheck` massal
  (perhatikan rate limit DOKU: jangan panggil status endpoint terlalu sering — lihat
  throttle 2 menit di `/api/payments/status/:orderId`).
- **Sinkronisasi dua arah ke Sheets** — hanya satu arah (DB → Sheet). Edit di Sheet tidak
  mengubah database. Ini disengaja: Sheet adalah salinan untuk client, bukan sumber kebenaran.

---

## 5. Peta file

| File | Peran |
|---|---|
| `server/lib/doku.js` | `createCheckout`, `checkTransaction`, `verifyNotification`, `digest`/`signature`, daftar channel Virtual Account, `isChannelInactiveError` |
| `server/lib/paymentMethods.js` | `paymentMethodAvailability()` — gabungan saklar admin + status konfigurasi gateway |
| `server/scripts/probe-doku.mjs` | Probe kredensial lokal: memastikan Client-Id + Secret Key valid dan cocok dengan `DOKU_MODE` |
| `GET /api/admin/payments/doku-probe` | Probe yang sama untuk deployment aktif (read-only, aman di produksi) |
| `server/routes/payments.js` | Buat payment, callback + `logWebhook`, status polling, hook export Sheet |
| `server/lib/notifications.js` | Template, `dispatchQueued`, `queueReminders`, `expireStalePayments` |
| `server/lib/sheets.js` | `enqueueSheetExport`, `dispatchSheetExports`, `buildSheetRow` |
| `server/routes/admin/payments.js` | API admin payments + webhook log + recheck + antrian Sheet |
| `server/routes/admin/notifications.js` | Cron dispatch (reminders + expiry + notif + retry Sheet) |
| `client/src/admin/pages/Payments.jsx` | Halaman admin Payments, Callback log, Sheet sync |
| `server/db/migrations/013_payment_ops.sql` | `webhook_logs`, `payments.expires_at`, switch notif customer |
| `server/db/migrations/014_sheet_exports.sql` | Tabel antrian `sheet_exports` |
| `server/db/migrations/020_doku_payments.sql` | `payments.provider`, `doku_token_id`, `card_masked`, `doku_channel` |
| `server/db/migrations/021_payment_method_toggles.sql` | Saklar metode pembayaran di `site_settings` |
| `docs/google-apps-script/Code.gs` | Skrip Apps Script siap tempel (penerima baris Sheet) |
| `vercel.json` | Cron harian `0 3 * * *` (batas Vercel Hobby); konfirmasi guest dikirim langsung dari callback |

---

## 6. Catatan channel (kasus sebelumnya — Duitku)

> Riwayat: sebelum migrasi ke DOKU, gateway yang dipakai adalah Duitku. Bagian ini
> dipertahankan sebagai catatan historis; kode Duitku sudah dihapus.

- `DUITKU_QRIS_METHOD=SQ` (Nusapay) **tidak aktif** di project Duitku saat itu, sehingga
  transaksi QRIS gagal. Kredensial merchant code + API key ternyata benar.
- Perbaikan: auto-fallback `SQ → SP (ShopeePay) → NQ (Nobu)`.
- Pembayaran QRIS sandbox yang berhasil: `CB-MXC2667Q47` (Rp 875.000) via **SP**.

Saat ini semua channel (QRIS, Virtual Account, Credit Card) ditangani DOKU Checkout,
jadi fallback channel manual tidak lagi diperlukan.

---

## 7. WhatsApp (Fonnte) — opsional, ada risiko blokir

Fonnte bukan API resmi WhatsApp: ia menyambung **nomor WhatsApp biasa** lewat protokol
WhatsApp Web. "Device" di dashboard Fonnte = satu nomor yang di-scan QR-nya, dan
**token device** itulah yang dipakai sebagai `FONNTE_TOKEN`.

Konsekuensi yang harus diketahui client:

- Nomor pengirim harus nomor WhatsApp aktif (disarankan **nomor khusus**, bukan nomor
  pribadi owner). HP harus tetap online dan WhatsApp tidak boleh logout.
- WhatsApp melarang client tidak resmi, jadi blokir **mungkin** terjadi. Profil paling
  aman adalah notifikasi transaksional volume kecil (kasus project ini); yang berisiko
  adalah blast promosi massal.
- Kalau WA gagal, baris notifikasi jadi `failed` setelah 3 percobaan — email tetap
  terkirim, jadi guest tidak kehilangan konfirmasi.

Karena itu `FONNTE_TOKEN` **tidak wajib**. Kalau belum siap, matikan
`notify_customer_whatsapp` di **Admin → Settings → Customer confirmations** dan biarkan
`notify_whatsapp` (admin) aktif dengan nomor owner. Alternatif resmi jangka panjang:
WhatsApp Cloud API (Meta) — perlu verifikasi bisnis dan template yang di-approve.

---

## 8. Google Sheet export

### Alur

1. Payment jadi `paid` (notifikasi DOKU **atau** tombol `Recheck` di admin) →
   `enqueueSheetExport()` menulis satu baris ke `public.sheet_exports`.
2. Baris itu langsung dikirim (`dispatchSheetExports(1, { ids })`) ke Apps Script Web App.
3. Kalau gagal → tetap `queued`, `attempts` naik. Cron harian dan tombol
   **Dispatch queue** di admin mencoba ulang sampai `attempts >= 3` (lalu `failed`).
4. Admin → Payments → tab **Sheet sync** menampilkan status, error, dan tombol **Resend**.

Idempotensi berlapis: unique index `sheet_exports_payment_key` (satu payment = satu
baris antrian) dan pengecekan `Order ID` di sisi Apps Script (satu order = satu baris Sheet).

### Setup (sekali, ±10 menit)

1. Buat Google Sheet kosong milik client.
2. **Extensions → Apps Script** → hapus isi `Code.gs` → tempel isi
   `docs/google-apps-script/Code.gs`.
3. Ganti `var SECRET = '...'` dengan nilai `SHEET_WEBHOOK_SECRET` (harus sama persis).
4. **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Copy URL yang berakhiran `/exec` → set `SHEET_WEBHOOK_URL` di Vercel.
6. Set `SHEET_WEBHOOK_SECRET` di Vercel → **redeploy** (env baru tidak aktif tanpa deploy ulang).
7. Verifikasi: buka `SHEET_WEBHOOK_URL` di browser → harus balas
   `{"ok":true,"service":"canyoning-bali-sheet"}`.

### Kalau nilai `SHEET_WEBHOOK_SECRET` di Vercel tidak terlihat

Vercel menyimpan environment variable sebagai **write-only**: setelah disimpan, nilainya
tidak bisa dibaca lagi dari dashboard. Kalau saat membuatnya toggle **Sensitive**
dinyalakan, nilainya benar-benar tidak bisa diambil lagi — termasuk lewat CLI.

Jadi jangan mencoba membaca yang lama. **Rotasi** saja (±2 menit):

1. Buat secret baru:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. Vercel → Settings → Environment Variables → `SHEET_WEBHOOK_SECRET` → **Edit** → tempel
   nilai baru → Save.
3. Tempel **nilai yang sama** ke `var SECRET = '...'` di `Code.gs`.
4. **Redeploy** Vercel, lalu Apps Script → **Deploy → Manage deployments → Edit →
   Version: New version → Deploy**.
5. Admin → Payments → **Sheet sync** → **Test connection**.

Kalau hanya ingin tahu apakah nilai yang sekarang **cocok**, tidak perlu membaca nilainya:
`Code.gs` sudah membandingkan keduanya. Tekan **Test connection** — `Bad secret` berarti
beda, `Connected. Secret accepted` berarti sama.

`npx vercel env pull` hanya berguna kalau variabelnya **tidak** ditandai Sensitive, dan
hanya menarik environment **Development**. `vercel env ls` hanya menampilkan nama, bukan
nilai.

### Kenapa secret lewat body, bukan header

Apps Script `doPost(e)` **tidak** mengekspos HTTP header. Karena Web App bersifat publik
(access: Anyone), request tanpa secret yang cocok akan ditolak `{ ok: false, error: 'Bad secret' }`.
Tanpa ini siapa pun bisa menyuntik baris palsu ke spreadsheet client.

### Kolom Sheet

```
Tanggal | Order ID | Nama | Email | WhatsApp | Tour | Tanggal Tour |
Peserta | Pickup | Amount | Plan | Method | Status | Paid At
```

Header dibuat otomatis di baris 1 (bold + frozen) saat baris pertama masuk.

### Diagnostik

`GET /api/health` sekarang mengembalikan blok `integrations`:

```json
"integrations": {
  "emailConfigured": true,
  "whatsappConfigured": false,
  "cronSecretSet": true,
  "sheetConfigured": true
}
```

Semuanya boolean — tidak ada nilai secret yang bocor. Kalau `sheetConfigured: false`,
berarti `SHEET_WEBHOOK_URL` belum masuk ke deployment yang aktif.

### Test connection (tanpa menulis baris)

Admin → Payments → tab **Sheet sync** → tombol **Test connection**. Endpoint-nya
`POST /api/admin/payments/sheet-exports/test`.

Cara kerjanya: server mengirim `POST` dengan `values: []` **dan `dryRun: true`**. `Code.gs`
memeriksa secret **sebelum** payload, lalu pada `dryRun` ia membuka spreadsheet dan
berhenti — tanpa `ensureHeader()` dan tanpa `appendRow()`. Jadi satu tombol membuktikan
tiga hal sekaligus: URL benar, secret cocok, dan spreadsheet benar-benar bisa dibuka.

| Jawaban Web App | Arti |
| --- | --- |
| `{ ok: true, dryRun: true, sheet: 'Bookings', rows: N }` | Semua sehat: secret cocok dan Sheet terbuka. **Tidak ada baris ditulis.** |
| `{ ok: false, error: 'Missing values' }` | Secret benar, tapi `Code.gs` yang di-deploy **versi lama** (belum ada cabang `dryRun`). Tempel ulang lalu deploy versi baru. |
| `{ ok: false, error: 'Error: Script ini tidak terikat pada spreadsheet…' }` | Script **standalone**. Isi `SPREADSHEET_ID` di `Code.gs`. Lihat di bawah. |
| `{ ok: false, error: 'Bad secret' }` | `SECRET` di `Code.gs` ≠ `SHEET_WEBHOOK_SECRET` di Vercel. |
| HTTP 405 + `host: docs.google.com` | Yang dipasang link **spreadsheet**, bukan URL Web App. Lihat di bawah. |
| HTML "Fungsi skrip tidak ditemukan: doGet" | Versi yang di-deploy **tidak berisi kode**. Lihat di bawah. |
| HTML (halaman login Google) | Deployment belum "Who has access: **Anyone**". |
| Timeout / `fetch failed` | URL salah, atau Apps Script tidak merespons dalam 15 detik. |

#### Kalau `detail` menampilkan `host: docs.google.com`

`SHEET_WEBHOOK_URL` berisi URL spreadsheet (`docs.google.com/spreadsheets/d/...`),
bukan URL Web App. Keduanya beda tempat:

- URL spreadsheet → dari address bar saat Sheet dibuka. **Bukan** ini yang dipakai server.
- URL Web App → **Apps Script editor → Deploy → Manage deployments →** copy yang
  berakhiran **`/exec`**, bentuknya
  `https://script.google.com/macros/s/AKfycb.../exec`.

Perbaiki: ganti `SHEET_WEBHOOK_URL` di Vercel dengan URL `/exec`, lalu **Redeploy**
(env tidak aktif tanpa deploy ulang), kemudian tekan **Test connection** lagi.

#### Kalau muncul `Fungsi skrip tidak ditemukan: doGet`

URL `/exec` sudah benar, tapi **versi yang di-deploy tidak berisi kode**. Biasanya karena
Web App di-deploy sebelum `Code.gs` ditempel, atau setelah mengedit kode tapi deployment
tidak diperbarui.

Perbaiki:

1. Buka project Apps Script → pastikan `Code.gs` berisi seluruh isi
   `docs/google-apps-script/Code.gs` (bukan kosong).
2. **Deploy → Manage deployments →** ikon pensil (**Edit**) → **Version: New version**
   → **Deploy**.
   Save saja **tidak** cukup: URL `/exec` tetap menunjuk versi lama sampai versi baru
   di-deploy.
3. Tekan **Test connection** lagi.

#### Kalau script-nya standalone (dibuat dari script.google.com/home)

Script yang tidak dibuat lewat **Extensions → Apps Script** dari dalam Sheet tidak punya
spreadsheet aktif, sehingga `SpreadsheetApp.getActiveSpreadsheet()` bernilai `null`.

Dua pilihan:

- **Disarankan** — buat ulang dari dalam Sheet: buka Sheet tujuan → **Extensions →
  Apps Script** → tempel `Code.gs` → deploy.
- Isi `var SPREADSHEET_ID = '<id>'` di baris atas `Code.gs`. Id diambil dari URL Sheet:
  `docs.google.com/spreadsheets/d/<ID>/edit`. Kalau `SPREADSHEET_ID` kosong dan script
  standalone, `Code.gs` membalas error yang menjelaskan hal ini, bukan
  `Cannot read properties of null`.

**Dispatch queue yang menghasilkan `0 row(s) sent, 0 failed` itu normal** kalau belum ada
payment berstatus `paid` — antrean memang kosong. Baris hanya dibuat saat payment jadi
`paid`. Untuk membuktikan end-to-end, buat satu transaksi sandbox DOKU lalu selesaikan.
