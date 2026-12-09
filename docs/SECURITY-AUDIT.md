# Security remediation — Canyoning Bali

Dokumen ini mencatat temuan audit dan langkah manual yang **tidak bisa** diotomasi
dari repo (butuh akses dashboard).

Tanggal audit: 2026-12-08

---

## 1. KRITIS — rotasi kredensial database (MANUAL, wajib)

Password PostgreSQL produksi pernah di-commit dalam plaintext ke repo **publik**
(`README.md`, `server/.env.example`). Password itu terbukti masih bisa login ke
pooler Supabase saat audit dilakukan.

Bug kode sudah diperbaiki (string dihapus dari file), tetapi **password lama tetap
valid sampai dirotasi**. Rotasi tidak dilakukan otomatis karena akan langsung
memutus produksi sebelum env Vercel ikut diperbarui.

### Langkah

1. Supabase → Project Settings → Database → **Reset database password**.
2. Salin connection string baru (Supavisor pooler, IPv4):
   `postgresql://postgres.<PROJECT_REF>:<PASSWORD_BARU>@aws-1-ap-northeast-2.pooler.supabase.com:5432/postgres`
3. Vercel → Project → Settings → Environment Variables → perbarui `DATABASE_URL`
   (dan `POSTGRES_URL` bila di-set) untuk Production, Preview, Development.
4. Redeploy, lalu verifikasi: `curl https://<domain>/api/health` harus
   `"database":"connected"`.
5. Perbarui `server/.env` lokal.

### Membersihkan riwayat git (opsional, setelah rotasi)

Rotasi sudah cukup membuat kebocoran tidak berbahaya. Membersihkan history hanya
kosmetik dan menulis ulang commit:

```bash
git filter-repo --path README.md --path server/.env.example --invert-paths --force
# atau, untuk pola teks tertentu:
git filter-repo --replace-text <(echo 'pariwisata123==>REDACTED')
```

Setelah itu `git push --force` dan minta kolaborator clone ulang.

---

## 2. Sudah diperbaiki di repo

| # | Temuan | Perbaikan |
|---|---|---|
| K2 | 4 tabel (`payments`, `webhook_logs`, `sheet_exports`, `google_place_cache`) tanpa RLS dan terbuka untuk `anon` | Migrasi `017_harden_new_tables.sql` mengunci **semua** tabel public; `schema.sql` disamakan |
| K3 | CORS memantulkan origin apa pun saat `CORS_ORIGIN` kosong | `server/app.js`: default `false` (deny) |
| K4 | HTML tanpa header keamanan | `vercel.json`: CSP, XFO, nosniff, Referrer-Policy, Permissions-Policy |
| H1 | `sanitize-html@2.17.1` rentan (4 advisory) | naik ke `2.18.2` |
| H2 | `react-router`/`vite` rentan | naik ke versi aman |
| H3 | Stored XSS via field `i18n` | `sanitizeI18n()` menyaring HTML per-field |
| H4 | `/api/availability/range` tanpa batas → 5.3 MB / 5.8 s | batas 366 hari |
| H5 | `/api/content` tanpa cache HTTP | `Cache-Control` + `ETag` |
| M1 | `/payments/status/:id` publik | rate limit |
| M6 | tanpa unique index `merchant_order_id` | sudah ada (unique) — diverifikasi |
| M7 | tanpa index `(tour_id, date)` | migrasi `018_perf_indexes.sql` |
| P1 | admin panel ikut bundle publik | `React.lazy` untuk `AdminApp` |
| P2 | asset ber-hash tidak di-cache | header immutable di `vercel.json` |

---

## 3. Temuan yang perlu keputusan produk

| # | Temuan | Catatan |
|---|---|---|
| M2 | `POST /api/payments` tidak cek kepemilikan booking | Booking memang tidak punya sesi tamu (id UUID acak 122-bit), jadi risikonya rendah. Bila ingin diperketat, tambahkan token booking saat create. |
| M5 | `x-admin-token` legacy masih diterima | Hanya aktif bila `ADMIN_TOKEN` di-set. Hapus env itu setelah semua skrip pindah ke JWT. |
| L2 | `/api/health` membocorkan fingerprint key | Berguna untuk diagnosa. Bisa dibatasi ke admin bila dianggap terlalu terbuka. |
