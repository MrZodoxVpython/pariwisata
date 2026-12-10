# Providers & Integrations — Canyoning Bali

Semua layanan pihak ketiga yang benar-benar dipakai aplikasi ini, apa yang mereka
kerjakan, env var yang dibutuhkan, dan bagaimana memverifikasi bahwa mereka hidup.

Dokumen ini **tidak** menggantikan [`PAYMENT-OPS.md`](PAYMENT-OPS.md). Di sana
pembahasan mendalam soal pembayaran dan Google Sheet; di sini peta besarnya.

---

## 0. Ringkasan

| # | Provider | Dipakai untuk | Wajib? | Status di produksi |
|---|---|---|---|---|
| 1 | **Supabase PostgreSQL** | Seluruh data: konten, booking, payment, admin | **Wajib** | `connected` |
| 2 | **Supabase Storage** | Upload gambar (galeri, tour, artikel) | Opsional | perlu dicek |
| 3 | **Vercel** | Hosting frontend + Express serverless + cron | **Wajib** | aktif |
| 4 | **DOKU** | Payment gateway: QRIS + Virtual Account + Credit Card | Wajib untuk bayar online | `sandbox` |
| 5 | **Resend** | Email transaksional | Opsional | `true` |
| 6 | **Fonnte** | WhatsApp transaksional | Opsional | `false` |
| 7 | **Google Places API (New)** | Rating + ulasan Google di beranda | Opsional | dari DB |
| 8 | **Tripadvisor (Terra)** | Rating + ulasan Tripadvisor | Opsional | dari DB |
| 9 | **Google Apps Script + Sheets** | Ekspor baris pembayaran ke spreadsheet client | Opsional | `true` |

Selain itu ada provider **sisi-browser** yang tidak punya API key dan tidak
muncul di `/api/health`: Google Fonts, Pexels, CDN Tripadvisor, YouTube
(nocookie), Imgbb, dan tautan `wa.me`. Semuanya dijelaskan di §10.

"Opsional" berarti: kalau tidak dikonfigurasi, aplikasi tetap jalan penuh dan
fitur itu hilang diam-diam (fail soft), bukan error.

### Prinsip yang berlaku untuk semua provider

1. **API key tidak pernah sampai ke browser.** Hanya `/api/health` yang
   menampilkan sidik jari (8 karakter SHA-256), bukan nilainya.
2. **Kegagalan provider tidak boleh menggagalkan alur utama.** Pembayaran tetap
   tercatat walau Sheet mati; halaman tetap tampil walau Google menolak key.
3. **Setiap integrasi punya satu titik diagnosa.** Lihat §12.

---

## 1. Matriks environment variable

Di-set di **Vercel → Project → Settings → Environment Variables**, lalu
**Redeploy** (env tidak aktif tanpa deploy ulang). Untuk lokal: `server/.env`.

### Wajib

| Variable | Provider | Catatan |
|---|---|---|
| `DATABASE_URL` | Supabase | **Harus** host pooler IPv4 (`aws-1-...pooler.supabase.com`). Host `db.*.supabase.co` hanya IPv6 dan gagal di Vercel. Jangan tambah `?sslmode=require`. |
| `ADMIN_JWT_SECRET` | internal | Min 16 karakter. Menandatangani sesi admin 8 jam. |
| `APP_BASE_URL` | internal | URL publik. Dipakai menyusun `callback_url` & `returnUrl` DOKU. |
| `DOKU_CLIENT_ID` | DOKU | Kosong ⇒ `POST /api/payments` balas 503. |
| `DOKU_SECRET_KEY` | DOKU | Harus pasangannya. Beda environment = tanda tangan ditolak. |

### Opsional

| Variable | Provider | Efek kalau kosong |
|---|---|---|
| `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` | Supabase Storage | Upload media balas 503; gambar lama tetap tampil. |
| `SUPABASE_STORAGE_BUCKET` | Supabase Storage | Default `media`. |
| `RESEND_API_KEY` | Resend | Email tidak dikirim; baris tetap masuk tabel `notifications`. |
| `MAIL_FROM` | Resend | Default `Canyoning Bali <info@canyoningbali.web.id>`. |
| `FONNTE_TOKEN` | Fonnte | WhatsApp tidak dikirim. |
| `CRON_SECRET` | internal | Cron dispatch hanya bisa dipicu admin yang login. |
| `SHEET_WEBHOOK_URL` + `SHEET_WEBHOOK_SECRET` | Apps Script | Baris tetap `queued`, tidak pernah terkirim. |
| `GOOGLE_PLACES_API_KEY` / `GOOGLE_PLACES_PLACE_ID` | Google | Beranda pakai ulasan kurasi dari DB. |
| `TRIPADVISOR_API_KEY` / `TRIPADVISOR_LOCATION_ID` | Tripadvisor | Blok Tripadvisor tidak dirender. |
| `ADMIN_TOKEN` | internal (legacy) | Hanya untuk skrip/curl. Panel admin pakai JWT. |
| `CORS_ORIGIN` | internal | Kosong ⇒ hanya origin yang sama. |
| `PG_POOL_MAX` | Supabase | Default 10 koneksi. |

### Variabel yang dibaca kode tapi jarang diisi

| Variable | Fungsi |
|---|---|
| `POSTGRES_URL`, `SUPABASE_DB_URL`, `POSTGRES_PRISMA_URL`, `POSTGRES_URL_NON_POOLING` | Alternatif `DATABASE_URL`, dicoba berurutan. |
| `POSTGRES_HOST` / `POSTGRES_PASSWORD` / `POSTGRES_USER` / `POSTGRES_DATABASE` / `POSTGRES_PORT` | Dirapikan jadi connection string kalau `DATABASE_URL` tidak ada. |
| `SITE_URL` | Origin kanonik untuk `sitemap.xml` dan tag SEO di build client. Kosong ⇒ dipakai host request (server) / `VERCEL_PROJECT_PRODUCTION_URL` (client). |
| `VERCEL_URL` | Fallback `APP_BASE_URL` untuk callback pembayaran. |
| `DOKU_MODE` | `sandbox` (default) atau `production`. |
| `DOKU_EXPIRY_MINUTES` | Default 60. Masa berlaku halaman checkout DOKU. |
| `NOWPAYMENTS_API_KEY` | API key NOWPayments. Kosong ⇒ opsi Bitcoin hilang. |
| `NOWPAYMENTS_IPN_SECRET` | Secret untuk `x-nowpayments-sig`. Kosong ⇒ semua callback ditolak. |
| `NOWPAYMENTS_API_BASE` | Default `https://api.nowpayments.io/v1`. |
| `BITCOIN_ADDRESS` | Warisan alur manual; tidak lagi dipakai membuat invoice. |
| `BITCOIN_IDR_RATE` | Warisan alur manual (fallback kurs CoinGecko). |
| `BITCOIN_EXPIRY_MINUTES` | Warisan alur manual; default 60. |
| `VITE_API_BASE_URL` | Client. `/api` untuk deploy satu domain. |
| `VITE_DEV_API_TARGET` | Client dev proxy. Default `http://localhost:3001`. |

> **Jangan pernah** menaruh `DOKU_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, atau
> `SHEET_WEBHOOK_SECRET` di variabel `VITE_*`. Semua `VITE_*` ikut ter-bundle ke
> JavaScript publik.

### Urutan pemilihan koneksi database

`server/lib/db.js` mencoba berurutan dan memakai yang pertama terisi:

```
DATABASE_URL → POSTGRES_URL → SUPABASE_DB_URL → POSTGRES_PRISMA_URL
→ POSTGRES_URL_NON_POOLING → rakit dari POSTGRES_* / PG*
```

`/api/health` mengembalikan `source` berisi nama yang menang — di produksi saat
ini `POSTGRES_URL`. Itu berguna saat menduga-duga env mana yang benar-benar
terpakai.

---

## 2. Supabase PostgreSQL — database

**Satu-satunya sumber kebenaran.** Semua konten publik, booking, payment, akun
admin, dan antrean notifikasi ada di sini. Tidak ada cache konten di memori
selain ulasan Google/Tripadvisor.

### Cara konek

`server/lib/db.js` membuat satu `pg.Pool` saat modul dimuat:

| Setelan | Nilai | Kenapa |
|---|---|---|
| `max` | `PG_POOL_MAX` (default 10) | Serverless Vercel membuka banyak instance; pool besar per instance akan menghabiskan kuota koneksi Supabase. |
| `idleTimeoutMillis` | 30 000 | Koneksi menganggur dilepas sebelum Supabase memutusnya. |
| `connectionTimeoutMillis` | 10 000 | Gagal cepat, bukan menggantung sampai function timeout. |
| `ssl` | `{ rejectUnauthorized: false }` | Wajib untuk pooler Supabase. Dimatikan otomatis untuk `localhost`/`127.0.0.1`. |

`stripUnsupportedSslParams()` membuang parameter SSL yang tidak dikenal `pg`
seperti `sslmode`/`ssl` di query string. Jadi menempelkan `?sslmode=require`
tidak membantu — malah bisa membuat `pg` melempar error.

### Skema dan migrasi

```
server/db/schema.sql          # skema dasar + RLS
server/db/migrations/         # 001 … 020, semuanya idempoten
server/db/migrate.js          # runner: npm run db:migrate
server/db/setup.js            # schema + migrasi + seed: npm run db:setup
```

Migrasi ditulis dengan `create table if not exists` / `add column if not exists`
sehingga aman dijalankan berulang. **Jalankan `npm run db:migrate` setiap kali
pull** — kode baru sering bergantung pada kolom dari migrasi terbaru, dan
kegagalan yang muncul kalau terlewat adalah `column ... does not exist` di
tengah request, bukan saat boot.

| Migrasi | Isi |
|---|---|
| `001_admin` | `admin_users`, `notifications`, `media`, `audit_logs`, kolom `notify_*` |
| `002`–`005` | Google Places, site settings, sumber review, Tripadvisor |
| `006`–`009` | Terjemahan, rentang peserta, email kontak, pembersihan demo |
| `010` | `notify_email` diisi dari `email` |
| `011` | `payments` + kolom pembayaran di `booking_requests` |
| `012` | `last_checked_at` untuk throttle `transactionStatus` |
| `013` | `webhook_logs`, `expires_at`, saklar notifikasi customer |
| `014` | `sheet_exports` |
| `015` | Cache Google Places (`google_place_cache`) |
| `016` | Kolom Bitcoin: `bitcoin_address`, `bitcoin_amount`, `bitcoin_rate`, `btc_txid` |
| `017` | Pengerasan tabel baru (constraint + RLS) |
| `018` | Index performa |
| `019` | `rate_limit_buckets` untuk rate limit lintas instance |
| `020` | `payments.provider`, `doku_token_id`, `card_masked`, `doku_channel` |
| `021` | Saklar metode pembayaran: `pay_qris_enabled`, `pay_va_enabled`, `pay_card_enabled` |
| `022` | NOWPayments: `np_invoice_id`, `np_invoice_url`, `np_payment_id`, `np_status`, `np_pay_address`, `np_pay_amount`, `np_pay_currency` (+ unique index parsial `np_payment_id`) |
| `023` | `payment_channel_health`: menandai channel DOKU yang menolak (`PAYMENT CHANNEL IS INACTIVE`) |

### Akun admin pertama

`npm run db:setup` membaca `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` dan
membuat satu baris `admin_users` dengan `role = 'owner'`. Di Vercel variabel ini
**tidak perlu** — akun sudah ada di database. Kalau password hilang, owner lain
mereset dari **Admin → Admin users**, atau lewat `db:setup` di lokal.

Password di-hash `bcrypt` cost 12. Token JWT berlaku 8 jam dan memuat
`token_version`; menaikkan versi (mis. saat ganti password) langsung membatalkan
semua token lama.

### RLS

`schema.sql` mengaktifkan Row Level Security untuk tabel-tabel yang dibaca
langsung dari browser. Server memakai service role / koneksi `postgres` sehingga
RLS tidak menghalangi API. Artinya: **jangan** pernah memakai anon key di server,
dan jangan menonaktifkan RLS untuk "mempercepat" — API tidak membutuhkannya.

### Kalau database mati

`/api/health` membalas `503` dengan `database: "unavailable"` dan pesan error
aslinya. Endpoint lain membalas `500`. Yang paling sering terjadi:

| Gejala | Penyebab |
|---|---|
| `getaddrinfo ENOTFOUND db.xxx.supabase.co` | Host direct (IPv6-only) dipakai di Vercel. Ganti ke pooler. |
| `too many clients already` | `PG_POOL_MAX` terlalu besar, atau banyak instance serverless. Turunkan ke 5. |
| `password authentication failed` | Password di `DATABASE_URL` salah atau mengandung karakter yang tidak di-encode. |
| `column ... does not exist` | Migrasi belum dijalankan. |

---

## 3. Supabase Storage — upload media

Dipakai **hanya** oleh panel admin untuk gambar galeri, tour, dan artikel.
Halaman publik tidak pernah mengunggah apa pun; mereka hanya memuat URL yang
sudah tersimpan di tabel `media`.

### Kenapa pakai signed upload

File tidak melewati Express. Server hanya menandatangani izin, browser mengunggah
langsung ke Supabase. Ini menghindari batas ukuran body Vercel (4,5 MB) dan
menghemat waktu function.

```
POST /api/admin/media/sign   { filename, contentType }
  → { path, token, signedUrl, publicUrl }

(browser PUT ke signedUrl)

POST /api/admin/media        { path, url, mime, size, width, height, alt, caption }
  → baris baru di public.media
```

### Aturan yang ditegakkan kode

- Hanya `image/*`. `contentType` lain dibalas `400`.
- Nama file dinormalkan: `slug-dari-nama-<uuid8>.<ext>`, ekstensi diturunkan dari
  MIME (bukan dari nama file, supaya `.php` tidak lolos).
- Path selalu `YYYY/MM/...` agar bucket tidak menumpuk di satu folder.
- Bucket default `media` (`SUPABASE_STORAGE_BUCKET`), **harus public-read** —
  kalau private, `getPublicUrl()` tetap mengembalikan URL yang akan 403.

### Kalau tidak dikonfigurasi

`GET /api/admin/media/config` → `{ configured: false }`. Panel admin menampilkan
peringatan dan tombol upload dinonaktifkan. Gambar yang sudah ada tetap tampil
karena URL-nya absolut. Menghapus baris `media` juga memanggil
`removeObject()` — kalau storage mati, objeknya tertinggal di bucket (tidak
berbahaya, hanya perlu dibersihkan manual).

---

## 4. Vercel — hosting dan cron

Satu project, dua peran: CDN untuk React, dan satu serverless function untuk
seluruh Express app.

### Bentuk deployment

```
client/dist/            → disajikan sebagai static (outputDirectory)
api/index.js            → satu function, menangani semua /api/*
server/app.js           → Express app yang di-import function itu
```

`vercel.json` memuat dua rewrite yang **wajib**:

| Rewrite | Kenapa |
|---|---|
| `/api/:path*` → `/api/index` | Catch-all bawaan Vercel (`api/[...path].js`) hanya cocok satu segmen, jadi `/api/admin/auth/login` akan 404 tanpa rewrite ini. |
| `/((?!api(?:/|$)).*)` → `/index.html` | Supaya React Router menangani `/packages`, `/admin`, dll. |

`api/index.js` mengembalikan prefix `/api` kalau rewrite menghapusnya, dan
membaca header `x-forwarded-uri` sebagai cadangan. Kalau Express gagal boot,
function membalas JSON `{ error: "API failed to start", message }` — bukan
halaman `FUNCTION_INVOCATION_FAILED` yang tidak informatif.

### Cron

```json
"crons": [{ "path": "/api/admin/notifications/dispatch", "schedule": "0 3 * * *" }]
```

Sekali sehari, 03:00 UTC = **11:00 WITA**. Plan Hobby Vercel tidak mengizinkan
cron lebih sering. Satu panggilan itu mengerjakan empat hal berurutan:

1. `queueReminders()` — antre pengingat H-1 untuk booking `confirmed` besok.
2. `expireStalePayments()` — tandai `pending` yang lewat `expires_at` jadi
   `expired`, lalu antre email `payment_expired`.
3. `dispatchQueued(50)` — kirim email/WhatsApp yang mengantre.
4. `dispatchSheetExports(50)` — kirim ulang baris Sheet yang gagal.

Untuk notifikasi tiap 15 menit, pakai penjadwal luar (mis. cron-job.org) yang
memanggil URL yang sama dengan header `Authorization: Bearer <CRON_SECRET>`.

### Catatan dependency

`sanitize-html` dipin ke **2.17.1**. Versi 2.17.2+ bergantung pada `htmlparser2`
v10/v12 yang ESM-only, sementara `sanitize-html` masih CommonJS — hasilnya
`ERR_REQUIRE_ESM` dan seluruh `/api/*` mati. Jangan naikkan sebelum upstream
memperbaiki.

---

## 5. DOKU — payment gateway (Checkout)

Satu-satunya jalur pembayaran online lewat gateway. Kode di `server/lib/doku.js`,
route di `server/routes/payments.js`.

> Bitcoin **bukan** channel DOKU. Bitcoin diselesaikan lewat hosted invoice
> NOWPayments (bagian 5b).

Integrasi memakai **DOKU Checkout** (hosted page): satu endpoint
`POST /checkout/v1/payment` mengembalikan `response.payment.url`, lalu browser
guest diarahkan ke halaman itu. Satu integrasi menutup QRIS, Virtual Account,
dan Credit Card sekaligus.

### Tiga channel yang ditawarkan

| Method internal | `payment_method_types` | Label UI |
|---|---|---|
| `qris` | `["QRIS"]` | QRIS |
| `atm_bersama` | daftar `VIRTUAL_ACCOUNT_*` (BCA, Mandiri, BRI, BNI, Permata, CIMB, DOKU) | Bank Transfer (Virtual Account) |
| `card` | `["CREDIT_CARD"]` | Visa / Credit Card |

Nama internal `atm_bersama` dipertahankan supaya baris `payments` lama tetap
bermakna; yang berubah hanya provider di belakangnya (Virtual Account DOKU).

### Metode mana yang benar-benar ditawarkan

"Ada di kode" tidak sama dengan "aktif di akun DOKU". Karena itu form booking
tidak lagi menghardcode keempat metode: ia bertanya dulu ke
`GET /api/payments/methods` (publik, `Cache-Control: no-store`).

```json
{
  "success": true,
  "gateway": "doku",
  "gatewayConfigured": true,
  "methods": {
    "qris":        { "enabled": true,  "reason": null },
    "atm_bersama": { "enabled": true,  "reason": null },
    "card":        { "enabled": false, "reason": "disabled_by_admin" },
    "bitcoin":     { "enabled": false, "reason": "gateway_not_configured" }
  }
}
```

`reason` ada tiga nilai:

| `reason` | Arti |
|---|---|
| `gateway_not_configured` | Kredensial DOKU kosong, atau `NOWPAYMENTS_API_KEY` belum diisi |
| `channel_inactive` | DOKU menolak channel itu dengan `PAYMENT CHANNEL IS INACTIVE` (belum diaktifkan di akun merchant) |
| `disabled_by_admin` | Saklar di **Site settings → Payment methods** dimatikan |

#### Channel yang mati di sisi DOKU

`PAYMENT CHANNEL IS INACTIVE` adalah keputusan akun merchant, bukan bug kode:
`payment_method_types` yang dikirim sudah sesuai dokumentasi
(`["QRIS"]`, `["CREDIT_CARD"]`, daftar `VIRTUAL_ACCOUNT_*`). Selama channel
belum diaktifkan, setiap checkout ke channel itu dijawab DOKU dengan `400`.

Karena itu kegagalan tersebut dicatat di `payment_channel_health` (migrasi
`023`) saat `POST /api/payments` menerima error itu, dan method tersebut
langsung hilang dari `GET /api/payments/methods` dengan `reason:
"channel_inactive"` — guest tidak lagi diarahkan ke halaman yang pasti gagal.

Catatan itu kedaluwarsa sendiri setelah **10 menit** (`CHANNEL_RETRY_MS` di
`server/lib/paymentMethods.js`), jadi begitu channel diaktifkan di dashboard
DOKU, method kembali muncul tanpa deploy. Checkout yang berhasil juga menghapus
catatan lama lewat `markChannelHealthy()`.

Cara mengaktifkan (di luar kode):

| Channel | Langkah |
|---|---|
| QRIS | DOKU Dashboard → **Settings → Account → Service → ADD SERVICE → QRIS → ACTIVATE**. Persetujuan 1–2 hari kerja. |
| Credit Card | Butuh perjanjian acquiring terpisah; hubungi DOKU. |

Sementara channel belum aktif, tamu tetap bisa membayar lewat **Virtual
Account**, yang sudah terbukti membuat checkout (`201`) di akun ini.

Saklar itu disimpan di `site_settings` (migrasi `021`), jadi admin bisa berhenti
menawarkan channel yang mati tanpa deploy. `POST /api/payments` memeriksa
daftar yang sama, sehingga tab lama yang masih menampilkan metode nonaktif
ditolak dengan `503` + `code: "PAYMENT_METHOD_UNAVAILABLE"` — bukan error mentah
dari DOKU.

### Tanda tangan (HMAC-SHA256, base64)

```
digest    = base64(sha256(rawJsonBody))                    // hanya POST
stringToSign =
  "Client-Id:<id>\nRequest-Id:<uuid>\nRequest-Timestamp:<iso8601>\n"
  "Request-Target:<path>\nDigest:<digest>"                 // baris Digest dihilangkan untuk GET
signature = "HMACSHA256=" + base64(hmacSha256(stringToSign, secretKey))
```

Header yang dikirim: `Client-Id`, `Request-Id` (uuid v4), `Request-Timestamp`
(ISO-8601 UTC), `Signature`. Secret key hanya dibaca server. Tidak pernah dikirim
ke browser, tidak pernah muncul di `/api/health` (hanya `keyFingerprint`, 8
karakter SHA-256).

### Alur lengkap

```
1. POST /api/bookings                    → booking_requests (status pending)
2. POST /api/payments { bookingId, method, plan }
     ├─ cek sudah ada payment 'paid'?  → kembalikan itu, jangan tagih dua kali
     ├─ cek payment 'pending' < 30 mnt → pakai ulang, jangan tumpuk order
     └─ createCheckout ke DOKU → simpan payments + kembalikan paymentUrl
3. Browser diarahkan ke paymentUrl DOKU
4. DOKU → POST /api/payments/callback (JSON)
     ├─ verifikasi signature atas raw body (req.rawBody)
     ├─ catat ke webhook_logs (selalu, termasuk yang ditolak)
     ├─ transaction.status SUCCESS → payment 'paid', booking 'confirmed', paid_at
     ├─ antre notifikasi customer_payment_received
     └─ antre baris sheet_exports
5. GET /api/payments/status/:orderId     → poll halaman /payment-result
     └─ jika callback belum tiba, tanya DOKU (throttle 2 menit)
```

Idempotensi dijaga di dua tempat: `payments.merchant_order_id` unik, dan
`sheet_exports.payment_id` unik — callback ganda tidak menambah baris Sheet dua
kali.

### Status DOKU

`transaction.status` dari notifikasi maupun `GET /orders/v1/status/{invoice}`:

| Status DOKU | Efek lokal |
|---|---|
| `SUCCESS` | `paid` + booking `confirmed` |
| `PENDING` / `REDIRECT` | tetap `pending` |
| `FAILED` | `failed` |
| `EXPIRED` / `TIMEOUT` | `expired` |
| `REFUNDED` | tidak menurunkan baris yang sudah `paid` |

### Throttle check status

DOKU meminta jeda minimal **60 detik** setelah pembayaran sebelum status
ditanyakan. Karena itu pengecekan remote hanya dilakukan bila `last_checked_at`
lebih tua dari 2 menit, dan hanya untuk payment `pending`. Callback tetap sumber
kebenaran utama.

### Sandbox vs production

| | Sandbox | Production |
|---|---|---|
| Base URL | `https://api-sandbox.doku.com` | `https://api.doku.com` |
| Kredensial | Client-Id + Secret Key sandbox | Client-Id + Secret Key produksi |
| QRIS | bisa disimulasikan di halaman checkout sandbox | pembayaran nyata |
| VA | nomor VA sandbox | pembayaran nyata |

**Penting:** kredensial sandbox dan produksi tidak bisa ditukar. `DOKU_MODE`
harus cocok dengan asal Client-Id, kalau tidak semua request ditolak dengan
signature tidak valid.

### Notification URL

DOKU mengirim notifikasi ke URL yang diset di Back Office. Supaya tidak
bergantung pada pengaturan dashboard, setiap checkout mengirim
`additional_info.override_notification_url` = `{APP_BASE_URL}/api/payments/callback`.
`order.callback_url` adalah tombol "Back to merchant", **bukan** URL notifikasi.

### Menguji tanpa uang sungguhan

1. `POST /api/payments` dengan `method: "atm_bersama"` atau `"qris"`.
2. Buka `paymentUrl` yang dikembalikan (halaman DOKU sandbox).
3. Selesaikan pembayaran memakai simulator di halaman itu.
4. DOKU mengirim notifikasi asli → payment `paid` → baris masuk Sheet.

### Kalau gagal

| Gejala | Arti |
|---|---|
| `503 Payment gateway is not configured yet.` | `DOKU_CLIENT_ID` atau `DOKU_SECRET_KEY` kosong di deployment aktif. |
| `502 DOKU rejected the payment request` | Client-Id dan Secret Key tidak sepasang, beda environment, atau payload ditolak. Pesan menyertakan `error_messages` dari DOKU. |
| `503 PAYMENT_METHOD_UNAVAILABLE` (`code` di body) | Channel itu tidak aktif di akun DOKU, atau dimatikan admin di **Site settings → Payment methods**. Guest diminta memilih metode lain; teks asli DOKU ada di log server. |
| Metode tertentu hilang dari form booking | `GET /api/payments/methods` melaporkan `enabled: false`. Cek `reason`: `disabled_by_admin` ⇒ nyalakan saklarnya; `gateway_not_configured` ⇒ env kredensial kosong (DOKU, atau `NOWPAYMENTS_API_KEY` untuk Bitcoin). |
| Payment tetap `pending` setelah dibayar | Notifikasi tidak sampai. Cek `APP_BASE_URL`, lalu tekan **Recheck** di admin. |
| `400 Bad Signature` di `webhook_logs` | Secret Key di server ≠ yang dipakai DOKU, atau `Request-Target` tidak cocok dengan path endpoint. |
| `500` pada setiap `POST /api/payments`, `/api/health` tetap `ok` | Migrasi belum jalan. Cek `payments.schema.ready`; `false` ⇒ `npm run db:migrate`. `missing` menyebut kolomnya (DOKU = `020_doku_payments.sql`, Bitcoin = `022_nowpayments.sql`). |

Detail operasional lengkap: [`PAYMENT-OPS.md`](PAYMENT-OPS.md).

---

## 5b. Bitcoin — hosted invoice via NOWPayments

DOKU tidak punya channel Bitcoin, jadi Bitcoin diselesaikan lewat **NOWPayments**
(hosted invoice), bukan gateway DOKU. Kode di `server/lib/nowpayments.js`, route di
`server/routes/payments.js`, probe di `server/scripts/probe-nowpayments.mjs`.

Alur manual lama (`server/lib/bitcoin.js`: alamat statis + `btc_txid` + **Mark paid**)
**tidak lagi membuat invoice**. Kolom `bitcoin_*` dan endpoint
`POST /api/payments/bitcoin/txid` dipertahankan hanya agar baris historis tetap
terbaca dan bisa ditandai lunas manual.

### Alur

| Langkah | Endpoint / aksi | Efek |
|---|---|---|
| 1 | `POST /api/payments` `{ method: "bitcoin" }` | `POST /v1/invoice` (IDR → BTC). Baris disimpan `provider='nowpayments'`, `np_invoice_id`, `np_invoice_url`, `np_status='waiting'` |
| 2 | Guest membuka `/payment-result?order=…` lalu menekan **Continue to payment** | Diarahkan ke `np_invoice_url` (halaman NOWPayments) |
| 3 | Guest membayar BTC di halaman NOWPayments | — |
| 4 | NOWPayments → `POST /api/payments/nowpayments/callback` | Signature diverifikasi, `np_payment_id`/`np_pay_*` disimpan; `payment_status: finished` ⇒ `paid` + booking `confirmed` + notifikasi + Sheet |
| 5 | `GET /api/payments/status/:orderId` (poll halaman hasil) | Bila callback belum datang, server menanyakan `GET /v1/payment/{id}` (throttle 2 menit) |

`POST /api/admin/payments/:id/recheck` **juga berlaku** untuk Bitcoin: ia memanggil
`GET /v1/payment/{np_payment_id}`. **Mark paid** tetap ada sebagai override manual.

### Pemetaan status

`server/lib/nowpayments.js` → `mapStatus()`:

| NOWPayments | Lokal | Catatan |
|---|---|---|
| `finished` | `paid` | Satu-satunya status yang mengonfirmasi booking |
| `waiting`, `confirming`, `confirmed`, `sending` | `pending` | Masih berjalan |
| `partially_paid` | `pending` | **Nominal kurang — jangan pernah auto-paid** |
| `failed` | `failed` | |
| `expired` | `expired` | |
| `refunded` | `null` | Tidak menurunkan baris yang sudah `paid` |

Baris yang sudah `paid` bersifat final: callback/IPN berikutnya hanya dicatat
sebagai `duplicate` di `webhook_logs` dan tidak pernah menurunkan status.

### Signature IPN

`x-nowpayments-sig` = HMAC-SHA512, hex, atas JSON dengan **key diurutkan rekursif**.
Karena itu verifikasi memakai `req.rawBody` (byte persis yang dikirim), bukan objek
hasil parse. Secret yang dipakai adalah `NOWPAYMENTS_IPN_SECRET` — **bukan**
`NOWPAYMENTS_API_KEY`; keduanya tidak bisa saling menggantikan.

### Nominal dan kurs

- Invoice dibuat `price_currency: 'idr'`, `pay_currency: 'btc'`. Kurs, alamat BTC, dan
  nominal satoshi **ditentukan NOWPayments** per invoice; server tidak menghitung kurs.
- Callback membawa `price_amount` + `price_currency`. Bila `price_currency = idr` dan
  nominalnya tidak cocok dengan yang kita tagih (toleransi Rp1), callback **ditolak**
  (400) dan tidak mengonfirmasi apa pun.
- `partially_paid` sengaja dibiarkan `pending` supaya kekurangan bayar tidak pernah
  dianggap lunas.

### Konfigurasi

| Variable | Wajib | Efek kalau kosong |
|---|---|---|
| `NOWPAYMENTS_API_KEY` | ya | Opsi Bitcoin hilang (`enabled: false`, `reason: gateway_not_configured`). |
| `NOWPAYMENTS_IPN_SECRET` | ya (produksi) | Invoice tetap dibuat, tetapi **semua callback ditolak** (`400 Bad Signature`) ⇒ pembayaran tidak pernah otomatis `paid`. |
| `NOWPAYMENTS_API_BASE` | tidak | Default `https://api.nowpayments.io/v1`. |
| `BITCOIN_ADDRESS`, `BITCOIN_IDR_RATE`, `BITCOIN_EXPIRY_MINUTES` | tidak | Warisan alur manual; tidak dipakai membuat invoice. |

`GET /api/health` melaporkan `nowpayments.configured`, `apiKeySet`, `ipnSecretSet`,
dan fingerprint 8 karakter untuk masing-masing — cukup untuk membandingkan
konfigurasi antar-deployment tanpa membocorkan nilainya.

### Probe

`node server/scripts/probe-nowpayments.mjs` memeriksa berurutan:

1. `GET /v1/status` — API key diterima.
2. `GET /v1/currencies` — `btc` tersedia sebagai `pay_currency`.
3. `GET /v1/min-amount?currency_from=btc&currency_to=idr` — minimum deposit masuk akal.

Tidak ada sandbox. Satu-satunya verifikasi otomatis adalah **simulasi IPN bertanda
tangan** (`server/test/nowpayments.test.js`); uji uang nyata cukup sekali dengan
nominal minimum.

### Kalau gagal

| Gejala | Arti |
|---|---|
| Opsi Bitcoin tidak muncul | `NOWPAYMENTS_API_KEY` kosong di deployment aktif. Cek `/api/health` → `nowpayments.apiKeySet`. |
| `502 The Bitcoin gateway rejected the payment request.` | `POST /v1/invoice` gagal (kredensial/parameter). Detail asli ada di log server. |
| Callback `400 Bad Signature` | `NOWPAYMENTS_IPN_SECRET` kosong atau salah, atau body diubah proxy. Bandingkan `ipnSecretFingerprint` di `/api/health`. |
| Callback `404 Unknown Order` | `order_id` tidak cocok dengan `merchant_order_id` mana pun. |
| Callback `400 Amount Mismatch` | `price_amount` tidak sama dengan `payments.amount`; callback tidak mengonfirmasi. |
| Status tetap `pending` setelah bayar | Tunggu konfirmasi on-chain lalu **Recheck** di Admin → Payments, atau cek `np_status`. |
| `partially_paid` | Nominal kurang. Biarkan `pending`; refund/konfirmasi dilakukan manual. |

---

## 6. Resend — email transaksional

Endpoint: `POST https://api.resend.com/emails`. Satu-satunya jalur email di
aplikasi ini; tidak ada SMTP.

### Konfigurasi

| Variable | Wajib | Catatan |
|---|---|---|
| `RESEND_API_KEY` | ya | Kosong ⇒ email tidak pernah dikirim. |
| `MAIL_FROM` | tidak | Default `Canyoning Bali <info@canyoningbali.web.id>` (domain terverifikasi akun). |

Domain pengirim harus **sudah diverifikasi** di dashboard Resend. Kalau belum,
Resend menolak dengan `403` dan pesannya tersimpan di kolom `error` tabel
`notifications`. `onboarding@resend.dev` hanya boleh mengirim ke alamat pemilik
akun — cukup untuk uji, tidak untuk tamu sungguhan. Karena itu default
`MAIL_FROM` menunjuk ke domain terverifikasi, bukan ke pengirim bersama itu.

### Template yang ada

Dirender oleh `render()` di `server/lib/notifications.js`:

| Template | Penerima | Kapan |
|---|---|---|
| `booking_created` | admin (`notify_email`) | Booking baru masuk |
| `booking_confirmed` | guest | Admin mengonfirmasi booking |
| `customer_payment_received` | guest | Payment jadi `paid` |
| `contact_message` | admin | Form kontak dikirim |
| `reminder_h1` | guest | H-1 sebelum tanggal tour, booking `confirmed` |
| `payment_expired` | guest | `expires_at` lewat sebelum dibayar |

Saklar per-guest ada di `site_settings`: `notify_customer_email` dan
`notify_customer_whatsapp` (default `true`). Kalau dimatikan, guest tidak
menerima email otomatis, tapi admin tetap menerima notifikasi internal.

### Antrean, bukan kirim langsung

Email tidak dikirim di dalam request. Alurnya:

```
queueNotification()  → insert ke public.notifications (status 'queued')
dispatchQueued(50)   → ambil queued, kirim, set 'sent' atau naikkan attempts
```

Maksimum **3 percobaan**; setelah itu `status = 'failed'` dan `error` berisi
pesan provider. Ini yang membuat Resend mati tidak menggagalkan booking.

### Kalau gagal

| Gejala | Arti |
|---|---|
| `Email provider error (401)` | `RESEND_API_KEY` salah atau sudah dicabut. |
| `Email provider error (403)` | Domain `MAIL_FROM` belum diverifikasi. |
| `Email provider error (422)` | Alamat tujuan tidak valid, atau `from` tidak sesuai format. |
| Baris tetap `queued` | Cron belum jalan. Picu manual: **Admin → Notifications → Dispatch**, atau `POST /api/admin/notifications/dispatch`. |
| `attempts = 3`, `failed` | Sudah menyerah. Perbaiki penyebabnya, lalu kirim ulang dari admin. |

---

## 7. Fonnte — WhatsApp transaksional

Endpoint: `POST https://api.fonnte.com/send`, header `Authorization: <token>`,
body `application/x-www-form-urlencoded` (`target`, `message`, `countryCode=62`).

### Konfigurasi

| Variable | Wajib | Catatan |
|---|---|---|
| `FONNTE_TOKEN` | ya | Kosong ⇒ WhatsApp tidak dikirim. Status di `/api/health`: `whatsappConfigured: false`. |

Nomor pengirim adalah nomor WhatsApp yang dipindai (scan QR) ke perangkat
Fonnte. Nomor tujuan dinormalkan ke format `62…` lewat `countryCode`.

### Risiko yang harus diketahui

Fonnte adalah gateway tidak resmi (bukan WhatsApp Business API). Konsekuensinya:

1. **Nomor bisa diblokir WhatsApp** kalau mengirim pesan massal atau template
   yang terdeteksi spam. Jangan pakai untuk broadcast promo.
2. **Tidak ada SLA.** Pesan bisa tertunda atau hilang tanpa error.
3. **Kuota berbayar.** Setiap pesan mengurangi saldo akun Fonnte.

Karena itu WhatsApp diperlakukan sebagai pelengkap: email tetap jalur utama, dan
semua pesan WhatsApp masuk antrean yang sama (`public.notifications`, channel
`whatsapp`) sehingga kegagalannya terlihat di admin, bukan hilang diam-diam.

### Kalau gagal

| Gejala | Arti |
|---|---|
| `WhatsApp provider error (401)` | Token salah. |
| `WhatsApp provider error (400)` | Nomor tujuan tidak valid, atau perangkat Fonnte tidak terkoneksi. |
| Pesan `queued` selamanya | `FONNTE_TOKEN` kosong di deployment aktif — cek `/api/health`. |
| Terkirim tapi tidak sampai | Nomor tujuan tidak punya WhatsApp, atau perangkat Fonnte offline. |

---

## 8. Google Places API (New) — rating & ulasan Google

Dipakai beranda untuk menampilkan rating dan ulasan terbaru dari Google Maps.

### Konfigurasi: dua sumber, DB menang

`getConfig()` membaca `site_settings` lebih dulu, env var sebagai cadangan:

```
google_api_key   || GOOGLE_PLACES_API_KEY
google_place_id  || GOOGLE_PLACES_PLACE_ID
```

Artinya key bisa diisi dari **Admin → Site settings** tanpa deploy ulang. Nilai
dari DB **mengalahkan** env — kalau sudah pernah diisi lewat admin, mengubah env
tidak berefek. Ini sumber kebingungan yang paling sering.

### Mode

| `google_mode` | Perilaku |
|---|---|
| `auto` (default) | Cari Place ID lewat Text Search memakai `google_query` (default "Canyoning Bali"), lalu simpan hasilnya ke `google_place_id`. |
| `manual` | Pakai `google_place_id` apa adanya, tanpa pencarian. |
| `off` | Jangan panggil Google sama sekali. |

### Dua endpoint Google yang dipanggil

| Endpoint | Untuk | Field mask |
|---|---|---|
| `POST places.googleapis.com/v1/places:searchText` | Resolusi nama → Place ID | `places.id,places.displayName,places.formattedAddress` |
| `GET places.googleapis.com/v1/places/{id}` | Rating + maks 5 ulasan | `id,displayName,rating,userRatingCount,googleMapsUri,reviews` |

Butuh **Places API (New)** aktif di Google Cloud, bukan Places API lama. Key
harus punya izin Places API; kalau tidak, balasannya `403` dan pesannya masuk
`google_last_error`.

### Cache dan backoff

| Aturan | Nilai | Alasan |
|---|---|---|
| TTL cache | 1 jam | Google melarang penyimpanan konten ulasan jangka panjang. |
| Backoff setelah gagal | 10 menit | Key salah tidak boleh menghantam Google di setiap request. |
| Backoff setelah kuota habis (`429`) | 1 jam | Kuota harian tidak akan pulih dalam 10 menit; retry hanya menghabiskan sisa jatah. |
| Timeout | 8 detik | Cepat gagal, jangan menahan render halaman. |

Cache disimpan di tabel **`public.google_place_cache`**, bukan di memori proses.
Alasannya: di Vercel setiap instance serverless punya memori sendiri, jadi cache
per-proses berarti puluhan panggilan Place Details per jam dan kuota harian
`GetPlaceRequest` habis. Dengan satu baris di Postgres, semua instance berbagi
TTL yang sama.

Saat Google tidak bisa dihubungi (termasuk `429`), pembacaan memakai baris cache
terakhir meski sudah kedaluwarsa (`allowStale`). Rating lama lebih baik daripada
beranda kosong; payload membawa `stale: true` supaya pemanggil tahu itu bukan
bacaan baru.

`clearCache()` **tidak menghapus** baris. Ia menggeser `fetched_at` ke epoch,
sehingga pembacaan normal menganggapnya kedaluwarsa tapi jalur gagal masih bisa
memakainya. Dengan begitu, tombol "Test Google" yang gagal karena kuota tidak
mengosongkan rating di beranda.

Cache hanya diinvalidasi kalau `google_api_key`, `google_mode`, `google_query`,
atau `google_place_id` berubah. Menyimpan pengaturan lain (nomor telepon, teks
pengumuman) tidak lagi memaksa panggilan Google baru.

### Fail soft

`getGoogleReviews()` mengembalikan `null` kalau mode `off`, key kosong, atau
panggilan gagal. `loadContent()` lalu mengirim `google: null`, dan beranda
memakai ulasan kurasi dari tabel `reviews`. **Halaman tidak pernah error karena
Google.**

Error terakhir disimpan di `site_settings.google_last_error` (dipotong 300
karakter) dan ditampilkan di panel admin, jadi tidak perlu baca log.

### Kalau gagal

| Gejala | Arti |
|---|---|
| `Text Search 403` | Key tidak punya akses Places API (New), atau API belum diaktifkan. |
| `Text Search 400` | `google_query` terlalu umum atau kosong. |
| `No place found for "<query>"` | Nama bisnis tidak cocok. Isi `google_place_id` manual dan set mode `manual`. |
| `Place Details 429` / `RESOURCE_EXHAUSTED` | Kuota harian `GetPlaceRequest` habis. Rating tetap tampil dari cache sampai kuota pulih besok; backoff otomatis 1 jam. Naikkan kuota di Google Cloud → Places API (New) → Quotas. |
| Rating tampil tapi ulasan kosong | Key tidak punya akses SKU **Enterprise + Atmosphere** (field `reviews`), atau place memang tanpa ulasan publik. Cek `reviews` di respons mentah; kalau `ABSENT` untuk semua tempat (mis. Eiffel Tower), itu masalah billing/tier project. |
| Perubahan env tidak berefek | Key sudah tersimpan di DB dan DB menang. Ubah dari Admin → Site settings. |

---

## 9. Tripadvisor (Terra) — rating & ulasan Tripadvisor

API lama (Content API) sudah deprecated; yang dipakai adalah **Terra Partner
API**. Butuh dua hal yang tidak semua akun punya: partner API key dan Location
ID yang sudah di-allowlist Tripadvisor untuk akun itu.

### Konfigurasi

| Sumber | Key |
|---|---|
| DB (`site_settings`) | `tripadvisor_api_key`, `tripadvisor_location_id`, `tripadvisor_mode` |
| Env (cadangan) | `TRIPADVISOR_API_KEY`, `TRIPADVISOR_LOCATION_ID` |

Sama seperti Google: **DB menang**. Mode: `off` (default), `on`, `manual`.

### Endpoint

```
GET https://terra.tripadvisor.com/api/locations/{id}?version=1
GET https://terra.tripadvisor.com/api/locations/{id}/reviews?version=1&language=en&size=5
```

Header `X-API-Key`. Keduanya dipanggil paralel. Timeout 8 detik, TTL cache 1 jam,
backoff 10 menit setelah gagal.

### Kenapa `mode` default `off`

Location ID harus di-allowlist dulu oleh Tripadvisor. Kalau `mode` default `on`
dan ID belum di-allowlist, setiap request beranda akan gagal dan membuang
kuota. Karena itu integrasi ini sengaja inert sampai admin menekan
**Test connection** di **Admin → Site settings**, yang sekaligus menyimpan key
dan mengubah mode menjadi `on` hanya jika berhasil.

### `hasReviews`

Terra bisa mengembalikan rating tanpa daftar ulasan. Field `hasReviews` dibuat
khusus supaya client tahu kapan harus *tidak* merender kartu ulasan kosong.
Ini kasus nyata, bukan teori.

### Kalau gagal

| Gejala | Arti |
|---|---|
| `401` / `403` dari Terra | Key bukan partner key, atau Location ID belum di-allowlist. |
| `404` di `/locations/{id}` | Location ID salah. |
| Rating ada, `hasReviews: false` | Lokasi ada tapi belum punya ulasan berbahasa Inggris. |
| Key tersimpan tapi tidak dipakai | `tripadvisor_mode` masih `off`. Jalankan **Test connection**. |

---

## 10. Provider sisi-browser — tanpa API key, tetap pihak ketiga

Bagian ini tidak muncul di `/api/health` karena **tidak ada yang bisa
dikonfigurasi**: browser memanggilnya langsung. Tetap penting dicatat, karena
setiap request membawa IP dan User-Agent pengunjung ke domain pihak ketiga.

| Provider | Dipakai untuk | Dimuat kapan | Kode |
|---|---|---|---|
| **Google Fonts** (`fonts.googleapis.com`, `fonts.gstatic.com`) | Font Manrope | Setiap halaman (`preconnect` + stylesheet) | `client/index.html:16-18` |
| **Pexels** (`images.pexels.com`) | Foto hero, foto sekunder, background CTA, OG/Twitter image | Setiap halaman | `client/index.html:15,25,31,32`, `client/src/pages/Home.jsx:401`, `client/src/pages/About.jsx:37`, `client/src/styles/site.css:588`, `client/src/lib/format.js` |
| **Tripadvisor CDN** (`dynamic-media-cdn.tripadvisor.com`) | 4 foto hero beranda | Beranda | `client/src/pages/Home.jsx:18-30` |
| **YouTube** (`youtube-nocookie.com`) | Video tur di dialog detail | **Hanya saat dialog tur dibuka** | `client/src/components/TourDialog.jsx:56` |
| **Imgbb** (`i.ibb.co.com`) | Favicon | Setiap halaman | `client/index.html:8` |
| **WhatsApp** (`wa.me`) | Tombol "Ask on WhatsApp" | Hanya saat diklik | 16 tempat di `client/src` |

Dua catatan yang sering salah dipahami:

- **YouTube tidak dimuat saat halaman dibuka.** `Dialog` hanya merender
  `children` ketika `open` bernilai true, jadi `iframe` baru dibuat setelah
  pengunjung menekan detail tur. Domainnya juga `youtube-nocookie.com`, bukan
  `youtube.com`.
- **`wa.me` bukan Fonnte.** Fonnte adalah pengiriman notifikasi dari server
  (butuh `FONNTE_TOKEN`). `wa.me` hanyalah tautan biasa: tidak ada API, tidak ada
  token, dan tidak ada data yang dikirim sampai pengunjung menekannya.

### Google ada di empat tempat — jangan tertukar

Saat mendiagnosa "Google-nya kok tidak jalan", pastikan yang dimaksud yang mana:

| Yang dipakai | Berjalan di | Butuh key? | Cara mematikan |
|---|---|---|---|
| **Google Fonts** | Browser | Tidak | Hapus `<link>` di `client/index.html` |
| **Places API (New)** | Server | Ya, tersimpan di DB | `google_mode = off` |
| **YouTube (nocookie)** | Browser | Tidak | Kosongkan `TOUR_VIDEO_ID` |
| **Tautan Google Maps** | Browser | Tidak | Otomatis dari `mapsUri`; hilang sendiri kalau Google mati |

Hanya nomor 2 yang punya kuota, biaya, dan pesan error di
`site_settings.google_last_error`. Tiga sisanya tidak pernah "gagal" dalam arti
API — paling jauh asetnya tidak termuat.

### Implikasi privasi

Banner cookie sekarang berbunyi jujur: yang disimpan di browser hanyalah bahasa,
mata uang, dan tema. Itu benar untuk `localStorage`, tapi **bukan** berarti tidak
ada request ke pihak ketiga. Google Fonts, Pexels, CDN Tripadvisor, dan Imgbb
tetap dihubungi pada setiap kunjungan.

Request tersebut adalah permintaan aset biasa (CSS dan gambar) yang tidak
memasang cookie di domain situs ini, jadi tidak melanggar klaim banner. Tapi IP
pengunjung tetap terlihat oleh CDN tersebut. Kalau nanti dibutuhkan pernyataan
GDPR yang ketat, dua pilihan: host sendiri font dan gambar, atau sebutkan CDN-nya
di kebijakan privasi.

### Kalau gagal

| Gejala | Arti |
|---|---|
| Huruf berubah jadi font sistem | `fonts.googleapis.com` diblokir (umum di jaringan kantor/sekolah). Tidak fatal. |
| Foto hero kosong | Pexels atau CDN Tripadvisor diblokir, atau ID fotonya dihapus. |
| Video hitam di dialog tur | YouTube diblokir, video di-private, atau embed dimatikan pemiliknya. |
| Favicon default browser | `i.ibb.co.com` diblokir. |
| Semua di atas | Tidak ada yang menggagalkan render React; halaman tetap tampil dengan aset yang berhasil dimuat. |

---

## 11. Google Apps Script + Sheets — ekspor baris pembayaran

Setiap payment yang jadi `paid` menghasilkan satu baris di spreadsheet client.
Baris itu **tidak** dikirim langsung dari callback — callback hanya mengantre,
lalu cron/admin yang mengirim. Alasannya: spreadsheet yang lambat atau mati tidak
boleh menahan callback DOKU.

### Alur

```
payment 'paid'
  → insert ke public.sheet_exports (status 'queued', unik per payment_id)
  → dispatchSheetExports(50): POST ke SHEET_WEBHOOK_URL
      ├─ Code.gs appendRow()
      └─ status 'sent'  |  gagal → 'queued' (maks 3x) → 'failed'
```

Tiga pemicu pengiriman: cron harian, tombol **Dispatch queue**, tombol
**Resend** per baris.

### Kontrak dengan `Code.gs`

| Field | Isi |
|---|---|
| `secret` | Sama dengan `SHEET_WEBHOOK_SECRET`. Diperiksa **sebelum** payload. |
| `values` | Array baris yang akan di-append. |
| `dryRun` | `true` ⇒ buka spreadsheet, balas status, **tanpa** tulis baris. |

Respons yang diharapkan:

```json
{ "ok": true, "dryRun": true, "sheet": "Bookings", "rows": 0 }
```

`dryRun` ada karena pengecekan yang hanya memvalidasi secret **tidak pernah**
menyentuh spreadsheet. Script standalone (dibuat dari `script.google.com/home`)
tanpa `SPREADSHEET_ID` akan lolos pengecekan itu, lalu gagal
`Cannot read properties of null` pada pembayaran asli pertama. `dryRun` menutup
celah itu: satu tombol membuktikan URL benar, secret cocok, **dan** Sheet terbuka.

### Setup singkat

1. Deploy `docs/google-apps-script/Code.gs` sebagai Web App:
   *Execute as: Me*, *Who has access: **Anyone***.
2. Copy URL `/exec` (bukan URL spreadsheet) ke `SHEET_WEBHOOK_URL`.
3. Samakan `SECRET` di `Code.gs` dengan `SHEET_WEBHOOK_SECRET`, lalu **Redeploy**.
4. **Admin → Payments → Sheet sync → Test connection**.

Target jawaban: `Connected. Secret accepted and sheet "Bookings" opened (N
row(s)); nothing was written.`

Langkah rinci, termasuk dua kegagalan umum (`host: docs.google.com` dan
`Fungsi skrip tidak ditemukan: doGet`), ada di
[`PAYMENT-OPS.md` §8](PAYMENT-OPS.md).

### Kalau gagal

| Gejala | Arti |
|---|---|
| `Missing values` | Secret benar, tapi `Code.gs` masih versi lama (belum ada cabang `dryRun`). Tempel ulang, deploy versi baru. |
| `Script ini tidak terikat pada spreadsheet…` | Script standalone. Isi `SPREADSHEET_ID` di `Code.gs`. |
| HTTP 405 + `host: docs.google.com` | `SHEET_WEBHOOK_URL` berisi URL spreadsheet, bukan URL `/exec`. |
| HTML "Fungsi skrip tidak ditemukan: doGet" | Deployment tidak berisi kode. Deploy ulang. |
| HTML halaman login Google | Akses deployment belum **Anyone**. |
| `failed` setelah 3 percobaan | Lihat kolom `error` di **Sheet sync**. |

---

## 12. `/api/health` — satu titik diagnosa

Satu request, tanpa autentikasi, tanpa membocorkan rahasia:

```bash
curl -s https://<domain>/api/health | jq
```

```json
{
  "status": "ok",
  "service": "canyoning-bali-api",
  "database": "connected",
  "source": "POSTGRES_URL",
  "timestamp": "2026-12-07T06:52:16.269Z",
  "payments": {
    "provider": "doku",
    "configured": true,
    "mode": "production",
    "baseUrl": "https://api.doku.com",
    "clientIdSet": true,
    "clientIdFingerprint": "7bcae66e",
    "secretKeySet": true,
    "keyFingerprint": "25058c7c",
    "appBaseUrl": "https://pariwisata-sooty.vercel.app",
    "expiryMinutes": 60,
    "envNames": ["DOKU_CLIENT_ID", "DOKU_MODE", "DOKU_SECRET_KEY"],
    "schema": { "ready": true, "missing": [] }
  },
  "integrations": {
    "emailConfigured": true,
    "whatsappConfigured": false,
    "cronSecretSet": true,
    "sheetConfigured": true
  }
}
```

### Cara membacanya

| Field | Artinya kalau `false` / aneh |
|---|---|
| `status` ≠ `ok` | Database tidak terjangkau. Lihat `error`. |
| `source` | Env mana yang menang. Kalau bukan yang Anda duga, env lain terisi juga. |
| `payments.configured` | `false` ⇒ Client-Id atau Secret Key kosong. |
| `payments.mode` | `sandbox` padahal harusnya live — salah `DOKU_MODE`. |
| `payments.baseUrl` | Host DOKU yang benar-benar dihubungi. `api-sandbox…` padahal live — salah `DOKU_MODE`. |
| `payments.envNames` | Nama env `DOKU*` yang sampai ke deployment. Nama tak dikenal (mis. `DOKU_CLIENTID`) = salah ketik. |
| `payments.schema.ready` | `false` ⇒ ada migrasi kolom pembayaran yang belum jalan; setiap pembayaran lewat jalur itu akan 500. `missing` menyebut kolomnya: `doku_*`/`provider` ⇒ `020_doku_payments.sql`, `np_*` ⇒ `022_nowpayments.sql`. |
| `keyFingerprint` | Bandingkan antar deployment. Beda = key berbeda. |
| `appBaseUrl` | Kalau `(unset)` atau domain lama, notifikasi DOKU akan salah alamat. |
| `whatsappConfigured` | `false` ⇒ `FONNTE_TOKEN` tidak sampai ke deployment aktif. |
| `sheetConfigured` | `false` ⇒ `SHEET_WEBHOOK_URL` kosong. |

`clientIdFingerprint` dan `keyFingerprint` adalah 8 karakter pertama SHA-256.
Cukup untuk memastikan dua deployment memakai kredensial yang sama, tidak cukup
untuk merekonstruksi nilainya.

`payments.schema` menjawab satu kegagalan yang dulu tak terlihat dari luar:
database yang belum menjalankan `020_doku_payments.sql` tetap membalas
`status: "ok"`, tetapi setiap `POST /api/payments` berakhir 500 karena insert
menyebut kolom `provider`/`doku_token_id` yang belum ada. Kalau `ready` bernilai
`false`, jalankan `npm run db:migrate`.

### Provider yang tidak muncul di health

Google Places dan Tripadvisor **sengaja tidak** ada di `/api/health` karena
konfigurasinya hidup di database, bukan env. Statusnya dibaca dari
`site_settings.google_last_error` / `tripadvisor_last_error` dan ditampilkan di
**Admin → Site settings**.

---

## 13. Peran dan akses

Provider tidak mengubah otorisasi, tapi relevan saat mendiagnosa "kenapa saya
tidak bisa buka halaman ini".

| Role | Bisa apa |
|---|---|
| `owner` | Semua, termasuk **Admin users** dan **Audit log**. |
| `manager` | Operasional + konten + payments + settings. Tidak bisa kelola admin. |
| `staff` | Bookings, Messages, Dashboard. Tanpa payments/settings. |

Endpoint admin memakai `requireAdmin` (JWT 8 jam, atau `x-admin-token` legacy) dan
`requireRole(...)`. Payments, settings, reports, notifications = `manager`.
Users dan audit = `owner`.

Yang perlu diingat saat mendiagnosa integrasi:

- **Test connection** untuk Google/Tripadvisor/Sheet butuh role `manager`.
- **Admin users** hanya `owner` — kalau tombol reset password tidak terlihat,
  itu sebabnya.
- Token bisa dicabut seketika dengan menaikkan `token_version` user tersebut.

---

## 14. Checklist menambah provider baru

Supaya tidak mengulang kesalahan yang sudah pernah terjadi di proyek ini:

1. **Env, bukan hardcode.** Tambahkan ke `server/.env.example` dengan komentar
   yang menjelaskan efeknya kalau kosong.
2. **Fail soft.** Provider opsional tidak boleh menggagalkan request utama.
   Bungkus dengan `try/catch`, kembalikan `null`, dan biarkan caller memakai
   fallback.
3. **Antrekan kalau bisa gagal.** Kalau provider bisa lambat/mati (email, Sheet,
   WhatsApp), tulis ke tabel antrean dan kirim dari cron — jangan di dalam
   request yang dilihat user.
4. **Timeout eksplisit.** Semua `fetch` keluar memakai `AbortSignal.timeout(...)`.
   8 detik untuk data tampilan, 15 detik untuk operasi yang ditunggu user.
5. **Jangan bocorkan rahasia.** Tambahkan ke `/api/health` hanya sebagai boolean
   atau fingerprint. Kalau key bisa diisi dari DB, kirim versi bertopeng
   (`••••••••`) plus flag `*_set`.
6. **Idempoten.** Kalau provider menghasilkan baris, pasang unique index supaya
   retry tidak menggandakan data.
7. **Satu titik diagnosa.** Setiap integrasi harus bisa diuji dari satu tombol di
   admin, dan pesan errornya harus menyebut apa yang salah — bukan sekadar
   "failed".
8. **Dokumentasikan kegagalan yang sudah pernah terjadi**, bukan hanya happy
   path. Tabel "Kalau gagal" di atas lebih berguna daripada paragraf fitur.

---

## 15. Peta file

| Provider | Kode | Migrasi | UI admin |
|---|---|---|---|
| PostgreSQL | `server/lib/db.js`, `server/db/*` | semua | — |
| Supabase Storage | `server/lib/storage.js`, `server/routes/admin/media.js` | `001` | Gallery, Tours, Articles |
| Vercel | `vercel.json`, `api/index.js` | — | — |
| DOKU | `server/lib/doku.js`, `server/routes/payments.js` | `011`–`013`, `020` | Payments |
| Resend / Fonnte | `server/lib/notifications.js` | `001`, `010`, `013` | Notifications |
| Google Places | `server/lib/googleReviews.js` | `002`, `003` | Site settings |
| Tripadvisor | `server/lib/tripadvisorReviews.js` | `004`, `005` | Site settings |
| Apps Script | `server/lib/sheets.js`, `docs/google-apps-script/Code.gs` | `014` | Payments → Sheet sync |
| Google Fonts | `client/index.html` | — | — |
| Pexels | `client/index.html`, `client/src/lib/format.js`, `client/src/styles/site.css` | — | — |
| CDN Tripadvisor | `client/src/pages/Home.jsx` | — | — |
| YouTube (nocookie) | `client/src/components/TourDialog.jsx` | — | — |
| Imgbb | `client/index.html` | — | — |
| `wa.me` | 16 tautan di `client/src` | — | — |

Dokumen terkait:

- [`PAYMENT-OPS.md`](PAYMENT-OPS.md) — operasional pembayaran & Sheet mendalam
- [`../README.md`](../README.md) — setup, skema, deploy
