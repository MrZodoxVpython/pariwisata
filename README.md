# Canyoning Bali — React + Node.js + Supabase

Aplikasi website canyoning yang sebelumnya berupa satu file `index.html` kini sudah dikonversi menjadi:

- **Frontend**: React 18 + Vite + Tailwind CSS + React Router
- **Backend**: Node.js + Express (REST API)
- **Database**: Supabase PostgreSQL (diakses dari server memakai `pg` / direct connection)
- **Deploy**: satu service — Express menyajikan API dan hasil build React sekaligus

Data tours, pickup, review, guide, galeri, artikel, FAQ, kebijakan, dan quiz sekarang **berasal dari database**, bukan file statis di frontend. Form booking dan contact juga tersimpan ke database.

---

## 1. Struktur folder

```
pariwisata/
├── client/                  # React + Vite
│   ├── src/
│   │   ├── admin/           # Admin panel (login, layout, 20 halaman)
│   │   ├── components/      # Navbar, Hero, dialogs, footer, dll.
│   │   ├── context/         # AppContext (content + dialog + toast)
│   │   ├── lib/             # api client, format & image helpers
│   │   ├── pages/           # Home, Packages, Detail, About, Gallery, Articles, Contact
│   │   └── styles/          # index.css (publik) + admin.css (panel admin)
│   ├── public/assets/tours/ # foto canyon lokal
│   └── .env.example
├── server/                  # Node.js + Express
│   ├── db/
│   │   ├── schema.sql       # skema PostgreSQL + RLS
│   │   ├── migrations/      # migrasi bertahap (001_admin.sql = tabel admin)
│   │   ├── migrate.js       # runner migrasi (idempoten)
│   │   ├── setup.js         # apply schema + migrasi + seed
│   │   └── seed-data/       # sumber data awal (dipakai saat seeding)
│   ├── lib/                 # pg pool, serializer, auth, storage, notifikasi
│   ├── middleware/          # admin auth (JWT + legacy token), rate limit
│   ├── routes/              # content, bookings, contact
│   │   └── admin/           # seluruh endpoint panel admin
│   ├── index.js
│   └── .env.example
├── index.html               # file lama (arsip, tidak dipakai aplikasi baru)
└── package.json             # script helper
```

---

## 2. Konfigurasi database

### Direct connection

Format resmi Supabase:

```
postgresql://postgres:PASSWORD@db.PROJECT_REF.supabase.co:5432/postgres
```

Untuk project ini, **jangan** menuliskan connection string asli di README. Ambil dari dashboard
Supabase → Project Settings → Database → Connection string, lalu simpan hanya di `.env` (lokal)
dan di Vercel → Settings → Environment Variables (produksi).

> Riwayat repo ini pernah memuat password database dalam plaintext. Password tersebut sudah
> dirotasi; string lama tidak berlaku lagi.

**Catatan penting:** host `db.<ref>.supabase.co` saat ini hanya punya record **IPv6**. Dari jaringan
yang tidak mendukung IPv6, koneksi akan gagal (`Network is unreachable`). Karena itu konfigurasi
`.env` di repo ini memakai **Supavisor pooler** (IPv4):

```
postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres
```

- Port `5432` = session mode (dipakai untuk migrasi/seeding).
- Port `6543` = transaction mode (opsional untuk API produksi).
- Jangan menambahkan `?sslmode=require` pada URL karena driver `pg` versi ini akan memaksa
  verifikasi sertifikat dan gagal dengan *self-signed certificate*. TLS sudah diatur di
  `server/lib/db.js` (`ssl: { rejectUnauthorized: false }`).

Login pooler memakai user `postgres.<project-ref>`, bukan `postgres`.

### Env server

`server/.env` (sudah dibuat, jangan di-commit):

```env
DATABASE_URL=postgresql://postgres.<PROJECT_REF>:PASSWORD@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres
PORT=3001
CORS_ORIGIN=http://localhost:5173
ADMIN_TOKEN=<token-rahasia-legacy>
PG_POOL_MAX=10

# --- Panel admin ---
ADMIN_JWT_SECRET=<string-random-min-16-karakter>   # menandatangani sesi admin (8 jam)
ADMIN_EMAIL=owner@example.com                      # dipakai sekali oleh db:setup
ADMIN_PASSWORD=ganti-dengan-min-8-karakter
ADMIN_NAME=Owner

# --- Upload media (Supabase Storage) — opsional ---
SUPABASE_URL=https://PROJECT_REF.supabase.co
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_STORAGE_BUCKET=media

# --- Notifikasi (opsional) ---
RESEND_API_KEY=
MAIL_FROM=Canyoning Bali <info@canyoningbali.web.id>
FONNTE_TOKEN=
CRON_SECRET=<string-random>                        # dipakai Vercel cron untuk dispatch

# --- Google Sheet (opsional) ---
# Deploy docs/google-apps-script/Code.gs sebagai Web App, lalu tempel URL /exec.
SHEET_WEBHOOK_URL=
SHEET_WEBHOOK_SECRET=<string-random>               # harus sama dengan SECRET di Code.gs

# --- Pembayaran DOKU (QRIS + Virtual Account + Credit Card) ---
DOKU_CLIENT_ID=<client-id-dari-back-office-doku>
DOKU_SECRET_KEY=<secret-key-dari-back-office-doku>
DOKU_MODE=sandbox                                  # sandbox | production
DOKU_EXPIRY_MINUTES=60
APP_BASE_URL=https://canyoningbali.com             # URL publik; notifikasi = {APP_BASE_URL}/api/payments/callback

# --- Bitcoin (hosted invoice via NOWPayments) ---
# DOKU tidak punya channel Bitcoin, jadi invoice dibuat NOWPayments dan guest
# membayar di halaman hosted mereka. NOWPayments memanggil IPN kita saat dana
# terkonfirmasi on-chain. Kosongkan NOWPAYMENTS_API_KEY untuk menyembunyikan
# opsi Bitcoin dari checkout; isi IPN secret agar callback bisa diverifikasi.
NOWPAYMENTS_API_KEY=
NOWPAYMENTS_IPN_SECRET=
NOWPAYMENTS_API_BASE=                              # opsional, default https://api.nowpayments.io/v1

# Warisan alur manual (server/lib/bitcoin.js); tidak lagi dipakai membuat invoice.
BITCOIN_ADDRESS=
BITCOIN_IDR_RATE=
BITCOIN_EXPIRY_MINUTES=60
```

### Env client

`client/.env`:

```env
VITE_API_BASE_URL=/api
```

Saat development, Vite mem-proxy `/api` ke `http://localhost:3001` (lihat `client/vite.config.js`).

---

## 3. Menjalankan aplikasi

Pertama kali:

```bash
npm run install:all
npm run db:setup        # membuat tabel + migrasi + mengisi data awal ke Supabase
```

`npm run db:setup` akan membuat akun owner pertama dari `ADMIN_EMAIL` / `ADMIN_PASSWORD`
(kalau belum ada akun admin).

Development (dua terminal):

```bash
npm run dev:server      # http://localhost:3001
npm run dev:client      # http://localhost:5173
```

Buka **http://localhost:5173** untuk situs publik, dan **http://localhost:5173/admin**
untuk panel admin.

Production (satu service):

```bash
npm run build           # build React ke client/dist
npm start               # Express menyajikan API + client/dist di :3001
```

Buka **http://localhost:3001** (publik) dan **http://localhost:3001/admin** (admin).

`npm run db:setup` aman dijalankan berulang dan **tidak menimpa konten yang sudah diedit
lewat panel admin**: seed hanya jalan saat tabel `tours` masih kosong. Untuk memaksa reset
konten ke data awal:

```bash
npm run db:seed          # = db:setup --force
```

Data `booking_requests` dan `contact_messages` tidak pernah dihapus oleh seed.

Migrasi skema admin dibungkus terpisah, jadi bisa dijalankan sendiri tanpa seed:

```bash
npm run db:migrate       # menerapkan server/db/migrations/*.sql (idempoten)
```

Test server (validasi, rate limit, signature pembayaran, sanitasi):

```bash
cd server && npm test
```

---

## 4. Skema database

Tabel utama:

| Tabel | Isi |
| --- | --- |
| `site_settings` | nama brand, telepon, email, alamat, jam, sosial media |
| `tours` | 4 canyon, harga, itinerary (JSONB), inclusions, requirements, dll. |
| `pickups` | titik jemput + biaya |
| `reviews` | review tamu |
| `guides` | profil guide |
| `gallery` | foto galeri |
| `articles` | artikel journal (HTML body) |
| `faqs` | pertanyaan umum |
| `policies` | privacy, terms, cancellation |
| `quiz_questions` | pertanyaan canyon matcher |
| `booking_requests` | permintaan booking dari form |
| `contact_messages` | pesan dari form contact |
| `admin_users` | akun panel admin (bcrypt + role owner/manager/staff) |
| `audit_logs` | jejak aksi admin |
| `tour_availability` | override kapasitas / tanggal tutup per tour |
| `booking_status_history` | riwayat perubahan status booking |
| `booking_notes` | catatan internal booking |
| `media` | pustaka media (Supabase Storage) |
| `notifications` | outbox notifikasi (email/WhatsApp) |

Semua tabel memakai **RLS enabled** dan akses `anon`/`authenticated` dicabut. Hanya server
(yang terhubung sebagai user `postgres`) yang bisa membaca/menulis.

---

## 5. API

| Method | Endpoint | Keterangan |
| --- | --- | --- |
| GET | `/api/health` | status server + database |
| GET | `/api/content` | semua konten sekaligus (dipakai frontend) |
| GET | `/api/tours` | daftar tour |
| GET | `/api/tours/:id` | detail tour |
| GET | `/api/pickups` | titik jemput |
| GET | `/api/reviews` | review |
| GET | `/api/guides` | guide |
| GET | `/api/gallery` | galeri |
| GET | `/api/articles` | artikel |
| GET | `/api/articles/:slug` | detail artikel |
| GET | `/api/policies/:slug` | privacy / terms / cancellation |
| POST | `/api/bookings` | buat booking request (publik, rate limited) |
| GET | `/api/bookings` | daftar booking (butuh `x-admin-token`) |
| PATCH | `/api/bookings/:id` | ubah status booking (butuh `x-admin-token`) |
| POST | `/api/contact` | kirim pesan contact (publik, rate limited) |
| GET | `/api/contact` | daftar pesan (butuh `x-admin-token`) |
| POST | `/api/payments` | buat transaksi (QRIS / Virtual Account / Credit Card via DOKU, atau invoice Bitcoin via NOWPayments) |
| POST | `/api/payments/bitcoin/txid` | kompatibilitas lama: guest mengirim transaction ID Bitcoin (tidak menandai lunas) |
| POST | `/api/payments/callback` | notifikasi server-to-server DOKU (signature diverifikasi) |
| POST | `/api/payments/nowpayments/callback` | IPN NOWPayments (HMAC-SHA512 `x-nowpayments-sig`) |
| GET | `/api/payments/status/:orderId` | status pembayaran + cek ulang ke DOKU/NOWPayments |

Contoh admin request:

```bash
curl http://localhost:3001/api/bookings \
  -H "x-admin-token: $(grep '^ADMIN_TOKEN=' server/.env | cut -d= -f2)"
```

Harga booking dihitung ulang di server dari harga tour + biaya pickup di database, jadi
client tidak bisa memanipulasi total.

### API panel admin (`/api/admin/*`)

Semua endpoint admin menerima `Authorization: Bearer <JWT admin>` (dari
`POST /api/admin/auth/login`). Token legacy `x-admin-token` tetap diterima sebagai owner
agar script lama tidak rusak.

| Grup | Endpoint |
| --- | --- |
| Auth | `POST /auth/login`, `GET /auth/me`, `POST /auth/logout`, `POST /auth/password` |
| Dashboard | `GET /dashboard` |
| Bookings | `GET /bookings`, `GET /bookings/:id`, `POST /bookings`, `PATCH /bookings/:id`, `POST /bookings/:id/notes`, `GET /bookings/export.csv` |
| Availability | `GET /availability`, `PUT /availability/:tourId/:date`, `POST /availability/bulk`, `DELETE /availability/:tourId/:date` |
| Messages | `GET /messages`, `GET /messages/:id`, `PATCH /messages/:id`, `POST /messages/:id/convert-to-booking` |
| Konten | `/tours`, `/pickups`, `/reviews`, `/guides`, `/gallery`, `/articles`, `/faqs`, `/policies`, `/quiz`, `/settings` |
| Media | `GET /media`, `GET /media/config`, `POST /media/sign`, `POST /media`, `PATCH /media/:id`, `DELETE /media/:id` |
| Laporan | `GET /reports`, `GET /reports/export.csv` |
| Notifikasi | `GET /notifications`, `POST /notifications/:id/retry`, `POST|GET /notifications/dispatch` |
| Pengguna | `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/reset-password`, `DELETE /users/:id` |
| Audit | `GET /audit` |

Hak akses per role:

- **staff** — dashboard, bookings, messages.
- **manager** — staff + konten, availability, reports, settings, notifikasi.
- **owner** — semuanya + users & audit log.

Endpoint publik `GET /api/availability?tourId=...&date=...` mengembalikan sisa kapasitas
(tanpa data pribadi) dan dipakai form booking untuk menampilkan ketersediaan.

---

## 6. Panel admin

Panel admin berada di `/admin` dan **terpisah dari layout situs publik** (tanpa navbar/footer
publik). Login memakai email + password akun `admin_users`, JWT berlaku 8 jam dan disimpan di
`sessionStorage`.

### Fitur

| Halaman | Kegunaan |
| --- | --- |
| Dashboard | statistik booking/pendapatan, grafik 30 hari, tour populer, trip terdekat |
| Bookings | daftar + filter + pencarian, buat booking manual, detail, ubah status, catatan, export CSV |
| Availability | kalender kapasitas per tour, tutup tanggal, bulk update, override per tanggal |
| Messages | inbox pesan contact, tandai status, catatan internal, konversi jadi booking |
| Konten | Tours (+duplicate/reorder), Pickup points, Reviews, Guides, Gallery, Articles, FAQs, Policies, Canyon matcher |
| Media | pustaka upload (Supabase Storage) + pilih gambar |
| Reports | ringkasan booking/pendapatan per rentang tanggal + export CSV |
| Notifications | outbox email/WhatsApp, retry, kirim manual |
| Site settings | kontak, sosial media, banner pengumuman, tujuan notifikasi |
| Admin users | kelola akun & role (owner-only) |
| Audit log | riwayat aksi admin (owner-only) |

Editor artikel & kebijakan memakai textarea HTML tanpa dependency, dan semua HTML disanitasi
di server (`sanitize-html`) sebelum disimpan.

### Upload media (opsional)

Upload diaktifkan dengan mengisi `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` (bucket
`media`, harus **public read**). Browser mengompres gambar ke WebP lalu upload lewat signed
URL. Kalau storage belum dikonfigurasi, tombol upload dinonaktifkan tetapi input gambar tetap
bisa memakai URL, id Pexels, atau path lokal (`/assets/...`).

### Notifikasi (opsional)

Setiap booking/contact baru serta booking yang di-`confirmed` menulis baris ke tabel
`notifications` (outbox). Pengiriman:

- **Email** — Resend (`RESEND_API_KEY`, `MAIL_FROM`).
- **WhatsApp** — Fonnte (`FONNTE_TOKEN`).
- **Reminder H-1** — otomatis diantre untuk booking `confirmed` yang berangkat besok.

Kirim outbox dari tombol **Send queued now** di halaman Notifications, atau lewat cron:

```
POST /api/admin/notifications/dispatch
Header: x-cron-secret: <CRON_SECRET>
```

Endpoint menerima header `x-cron-secret: <CRON_SECRET>` **atau** `Authorization: Bearer <CRON_SECRET>`
(Vercel cron mengirim bentuk bearer) — cukup set env `CRON_SECRET` di Vercel.

#### Penjadwal 15 menit di plan Hobby

Plan **Hobby Vercel hanya mengizinkan cron harian**, sehingga schedule `*/15 * * * *`
ditolak saat deploy. Karena itu `vercel.json` memakai schedule harian (`0 3 * * *`)
sebagai **cadangan**, sedangkan penjadwal tiap 15 menit dijalankan dari luar lewat
layanan cron gratis [cron-job.org](https://cron-job.org).

Setup sekali saja:

1. Daftar gratis di [cron-job.org](https://cron-job.org) dan login.
2. **Create cronjob**, isi:
   - **Title**: `Dispatch notifications`
   - **URL**: `https://domain-vercel-anda.vercel.app/api/admin/notifications/dispatch`
   - **Schedule**: *Every 15 minutes* (atau ekspresi `*/15 * * * *`)
   - **Request method**: `POST`
   - **Headers** (bagian *Advanced*): tambah baris
     `x-cron-secret` = `<nilai CRON_SECRET>` (harus sama dengan env di Vercel)
3. Simpan, lalu klik **Run now** untuk menguji. Respons harus
   `{"success":true,"processed":...,"sent":...,"failed":...}`.

Log eksekusi bisa dilihat di dashboard cron-job.org, sedangkan hasil dispatch
(`processed`, `sent`, `failed`) juga tampil di halaman **Notifications** admin.

> Tip: aktifkan notifikasi email di cron-job.org agar Anda diberi tahu jika penjadwal
> mulai gagal (mis. domain berubah atau `CRON_SECRET` diganti).

### Pembayaran DOKU (QRIS + Virtual Account + Credit Card)

Checkout memakai gateway **DOKU** (DOKU Checkout / hosted page). Alurnya:

1. Guest mengirim booking (`POST /api/bookings`, status `pending`).
2. Frontend memanggil `POST /api/payments` dengan `{ bookingId, method, plan }`.
3. Server membuat checkout DOKU (`POST /checkout/v1/payment`), menyimpannya di tabel
   `payments`, lalu mengembalikan `paymentUrl`. Guest diarahkan ke halaman pembayaran DOKU.
4. Setelah dibayar, DOKU mengirim notifikasi ke `POST /api/payments/callback`. Signature
   HMAC-SHA256 (base64) diverifikasi atas raw body; `transaction.status = SUCCESS`
   mengubah payment menjadi `paid` dan booking menjadi `confirmed` (plus notifikasi
   email/WhatsApp bila diaktifkan).
5. Halaman `/payment-result?order=<merchantOrderId>` menampilkan status dan melakukan
   pengecekan ulang ke DOKU (`GET /api/payments/status/:orderId`) bila notifikasi belum tiba.

Setup:

1. Isi `DOKU_CLIENT_ID` dan `DOKU_SECRET_KEY` dari Back Office DOKU (Settings → API Keys).
2. Set `DOKU_MODE=sandbox` untuk uji, `production` untuk live.
3. Set `APP_BASE_URL` ke URL publik (mis. `https://canyoningbali.com`). Notifikasi dikirim
   ke `{APP_BASE_URL}/api/payments/callback` (juga dikirim sebagai
   `override_notification_url` pada setiap checkout, jadi tidak bergantung pada Back Office).
4. Jalankan migrasi: `npm run db:migrate` (membuat tabel `payments` + kolom pembayaran).
5. Metode yang tersedia: QRIS, Bank Transfer (Virtual Account), dan Visa / Credit Card —
   semuanya lewat satu integrasi DOKU Checkout.

### Bitcoin (hosted invoice via NOWPayments)

DOKU tidak menyediakan channel Bitcoin, jadi Bitcoin diselesaikan lewat
**NOWPayments** dengan hosted invoice:

1. Guest memilih **Bitcoin** di checkout. `POST /api/payments` dengan
   `{ method: "bitcoin" }` memanggil `POST /v1/invoice` NOWPayments
   (`price_currency: idr`, `pay_currency: btc`). Baris `payments` menyimpan
   `np_invoice_id`, `np_invoice_url`, dan `np_status = waiting`.
2. Halaman `/payment-result?order=<merchantOrderId>` menampilkan tombol
   **Continue to payment** ke halaman hosted NOWPayments. Kurs, alamat BTC, dan
   nominal satoshi ditentukan NOWPayments per invoice.
3. NOWPayments memanggil `POST /api/payments/nowpayments/callback`. Signature
   `x-nowpayments-sig` (HMAC-SHA512 atas body dengan key diurutkan rekursif)
   diverifikasi terhadap `req.rawBody` memakai `NOWPAYMENTS_IPN_SECRET`.
   `payment_status: finished` ⇒ payment `paid`, booking `confirmed`, notifikasi
   owner/guest, dan baris Google Sheet — efek samping yang sama dengan DOKU.
   `partially_paid` sengaja tetap `pending`.
4. **Recheck** di **Admin → Payments** berlaku untuk Bitcoin: ia menanyakan
   `GET /v1/payment/{np_payment_id}`. **Mark paid** tetap ada sebagai override manual.

Halaman hasil juga mem-poll `GET /api/payments/status/:orderId`; server hanya
menanyakan ulang ke NOWPayments paling sering sekali per 2 menit. Callback tetap
sumber kebenaran utama.

`GET /api/health` menampilkan `nowpayments.configured`, `apiKeySet`,
`ipnSecretSet`, dan fingerprint 8 karakter (tanpa membocorkan nilai). Probe
kredensial: `node server/scripts/probe-nowpayments.mjs`.

**Operasional & troubleshooting pembayaran:** lihat
[`docs/PAYMENT-OPS.md`](docs/PAYMENT-OPS.md) — status tiap klaim, tabel
`webhook_logs`, job `expired`, notifikasi ke guest, halaman **Admin → Payments**,
dan cara menguji callback tanpa scan QR.

**Semua provider pihak ketiga** (Supabase, Vercel, DOKU, Resend, Fonnte, Google
Places, Tripadvisor, Apps Script/Sheets) beserta env var, alur, dan cara
mendiagnosanya: lihat [`docs/PROVIDERS.md`](docs/PROVIDERS.md).

> Jangan pernah menaruh API key di kode frontend. Key hanya dibaca server dari `server/.env`.

---

## 7. Deploy ke Vercel (full-stack)

Repo ini sudah menyertakan `vercel.json` di root agar Vercel:

1. Meng-install dependency `server/` dan `client/`.
2. Mem-build React dari `client/`.
3. Menjalankan Express sebagai serverless function di `api/index.js`
   (semua request `/api/*` diteruskan ke Express).

```json
{
  "installCommand": "npm --prefix server install && npm --prefix client install",
  "buildCommand": "npm --prefix client run build",
  "outputDirectory": "client/dist",
  "rewrites": [
    { "source": "/api/:path*", "destination": "/api/index" },
    { "source": "/((?!api(?:/|$)).*)", "destination": "/index.html" }
  ],
  "crons": [
    { "path": "/api/admin/notifications/dispatch", "schedule": "0 3 * * *" }
  ]
}
```

Rewrite pertama **wajib**: catch-all `api/[...path].js` bawaan Vercel hanya cocok satu
segmen, sehingga tanpa rewrite ini route seperti `/api/admin/auth/login` dibalas 404 oleh
Vercel dan tidak pernah sampai ke Express. Rewrite `/api/:path*` → `/api/index`
meneruskan semua path API ke satu function `api/index.js`.

Schedule di atas **harian**, karena plan Hobby Vercel tidak mengizinkan cron lebih dari
sekali per hari. Untuk pengiriman notifikasi tiap 15 menit, pakai penjadwal gratis
**cron-job.org** — lihat bagian **Notifikasi** di atas.

> Catatan dependency: `sanitize-html` sengaja dipin ke **2.17.1**. Mulai 2.17.2 package
> itu bergantung pada `htmlparser2` v10+/v12 yang **ESM-only**, padahal `sanitize-html`
> masih CommonJS — akibatnya terjadi `ERR_REQUIRE_ESM` dan `/api/*` gagal dengan
> `FUNCTION_INVOCATION_FAILED`. Jangan naikkan versinya sebelum upstream memperbaiki ini.

### Environment variables yang wajib di-set di Vercel

Buka **Project → Settings → Environment Variables**, lalu tambahkan:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | `postgresql://postgres.<PROJECT_REF>:PASSWORD@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres` |
| `ADMIN_TOKEN` | token rahasia admin legacy (bebas, string panjang) |
| `ADMIN_JWT_SECRET` | string random min 16 karakter untuk sesi admin panel |
| `CORS_ORIGIN` | `https://domain-vercel-anda.vercel.app` (opsional) |
| `SUPABASE_URL` | (opsional) untuk upload media |
| `SUPABASE_SERVICE_ROLE_KEY` | (opsional) untuk upload media |
| `RESEND_API_KEY` / `MAIL_FROM` | (opsional) notifikasi email |
| `FONNTE_TOKEN` | (opsional) notifikasi WhatsApp |
| `CRON_SECRET` | string random untuk mengamankan cron dispatch |
| `DOKU_CLIENT_ID` | Client-Id dari Back Office DOKU |
| `DOKU_SECRET_KEY` | Secret Key dari Back Office DOKU |
| `DOKU_MODE` | `sandbox` untuk uji, `production` untuk pembayaran live |
| `APP_BASE_URL` | URL publik situs, mis. `https://canyoningbali.com` |
| `NOWPAYMENTS_API_KEY` | API key NOWPayments; kosong = Bitcoin disembunyikan |
| `NOWPAYMENTS_IPN_SECRET` | secret verifikasi `x-nowpayments-sig`; kosong = callback ditolak |
| `NOWPAYMENTS_API_BASE` | (opsional) default `https://api.nowpayments.io/v1` |
| `BITCOIN_ADDRESS` | (warisan) alur manual lama; tidak dipakai membuat invoice |
| `BITCOIN_IDR_RATE` | (warisan) fallback kurs IDR/BTC alur manual |

> Akun owner pertama dibuat lewat `npm run db:setup` secara lokal (dari `ADMIN_EMAIL` /
> `ADMIN_PASSWORD`). Di Vercel tidak perlu `ADMIN_PASSWORD`; login-kan akun yang sudah ada.
> Jika lupa password, owner bisa mereset dari halaman **Admin users**.

Nilai `DATABASE_URL` harus memakai **pooler IPv4** (host `aws-1-ap-northeast-2.pooler.supabase.com`),
bukan host `db.*.supabase.co` yang hanya IPv6. Jangan menambahkan `?sslmode=require`.

Setelah menambah environment variable, lakukan **Redeploy**. Tidak perlu mengubah
`VITE_API_BASE_URL`: frontend otomatis memanggil `/api` di domain yang sama.

Cek setelah deploy:

```
https://domain-vercel-anda.vercel.app/api/health
```

### Rate limit di lingkungan serverless

Batas request publik (`/api/bookings`, `/api/contact`, `/api/payments`) dan lockout
login admin disimpan di tabel `public.rate_limit_buckets` (migrasi `019_rate_limits.sql`).
Itu penting di Vercel: setiap lambda punya memori sendiri, jadi penghitung per-proses
sebelumnya bisa dikalikan hanya dengan menyebar request ke beberapa instance.

Kalau database tidak bisa dihubungi, limiter otomatis jatuh ke penghitung per-proses
(perilaku lama) alih-alih mengembalikan 500 — jadi **jalankan `npm run db:migrate`
setelah deploy** agar proteksinya benar-benar lintas instance. Tabel ini ber-RLS dan
tidak memberi grant ke `anon`/`authenticated`.

Harus mengembalikan `{"status":"ok","database":"connected",...}`.

### Troubleshooting

| Gejala | Penyebab & solusi |
| --- | --- |
| `connect ECONNREFUSED 127.0.0.1:5432` | `DATABASE_URL` tidak terbaca saat runtime. Tambahkan env di Vercel, centang environment **Production** (dan **Preview** jika memakai preview URL), lalu **Redeploy**. |
| `/api/health` → `database: "not_configured"` | Sama seperti di atas — env belum masuk ke deployment. Environment variable baru hanya berlaku setelah redeploy. |
| `/api/health` → `database: "unavailable"` | URL ada tetapi koneksi gagal. Pastikan memakai host pooler IPv4, user `postgres.<project-ref>`, dan tanpa `?sslmode=require`. |
| `/api/*` → 503 `Admin login is disabled` | `ADMIN_JWT_SECRET` belum di-set di Vercel. Tambahkan di **Settings → Environment Variables** (Production), lalu **Redeploy**. Tanpa ini admin panel tidak bisa login. |
| `/api/*` → 404 (`NOT_FOUND` dari Vercel, bukan JSON) | Route API dengan ≥2 segmen tidak sampai ke function. Vercel hanya memetakan catch-all `api/[...path].js` ke satu segmen, jadi `vercel.json` memakai rewrite `/api/:path*` → `/api/index` + file `api/index.js`. Jangan hapus rewrite tersebut. |
| `/api/*` → 500 `FUNCTION_INVOCATION_FAILED` | Function crash saat load. Cek log function di Vercel; penyebab yang pernah terjadi di repo ini adalah `ERR_REQUIRE_ESM` dari `sanitize-html` (lihat catatan pin versi di atas). |
| `/api/*` → 500 `API failed to start` | Pesan `message` pada response menunjukkan penyebab persisnya (mis. `Cannot find module 'x'` atau `ERR_REQUIRE_ESM`). Perbaiki dependency lalu redeploy. |

Server juga menerima env bawaan integrasi Supabase/Vercel (`POSTGRES_URL`, `POSTGRES_PRISMA_URL`,
`SUPABASE_DB_URL`, atau kombinasi `POSTGRES_HOST`/`POSTGRES_USER`/`POSTGRES_PASSWORD`), tetapi
`DATABASE_URL` tetap yang paling disarankan.

Alternatif single-service di VPS/Render: build client lalu jalankan `npm --prefix server start`
— Express otomatis menyajikan `client/dist`.

---

## 8. Yang berubah dari versi lama

- Semua konten dipindahkan dari `client/src/data/*` ke tabel Supabase.
- Form booking tidak lagi menulis langsung dari browser ke Supabase; sekarang melalui API
  `POST /api/bookings` yang memvalidasi input dan menghitung total.
- Ditambahkan halaman **detail paket** (`/packages/:id`) yang sebelumnya link-nya belum ada route-nya.
- Bug JSX pada About, Contact, dan Gallery diperbaiki.
- Dialog booking, artikel, dan quiz sekarang dikelola lewat React context, bukan variable global
  `window.__open*`.
- Tema gelap/terang, bottom navigation mobile, reveal animation, dan toast tetap dipertahankan.