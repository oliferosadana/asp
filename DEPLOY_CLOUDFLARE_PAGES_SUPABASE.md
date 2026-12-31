# Panduan Deploy ke Cloudflare Pages + Self-Hosted Supabase

Aplikasi **ASP — Amanda Showcase Partner (`brownies-pos`)** sudah siap di-deploy ke **Cloudflare Pages** dengan **Cloudflare Pages Functions** (`functions/api/[[path]].js`) yang terhubung ke **Self-Hosted Supabase** Anda.

---

## 1. Siapkan Database di Self-Hosted Supabase
1. Buka **SQL Editor** pada dashboard **Self-Hosted Supabase** Anda.
2. Salin seluruh isi file [supabase/schema.sql](supabase/schema.sql) lalu jalankan (**Run**).
3. Pastikan ke-19 tabel berhasil dibuat beserta data awal akun demo (password default semua akun: `123456`).
4. Catat dua kredensial dari Self-Hosted Supabase Anda:
   - `SUPABASE_URL` (contoh: `https://supabase.domain-anda.com`)
   - `SUPABASE_SERVICE_ROLE_KEY` (kunci `service_role`, **jangan** gunakan `anon` key karena API backend berjalan di server Cloudflare Pages Functions).

---

## 2. Deploy ke Cloudflare Pages

### Opsi A: Via GitHub / Git Integration (Direkomendasikan)
1. Push repository `brownies-pos` ke GitHub/GitLab.
2. Buka **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
3. Isi pengaturan build:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Klik **Save and Deploy**.

### Opsi B: Via Wrangler CLI
```powershell
npm run build
npx wrangler pages deploy dist --project-name amanda-showcase-partner
```

---

## 3. Atur Environment Variables di Cloudflare Pages
Masuk ke **Cloudflare Pages → Settings → Environment variables** (untuk **Production** & **Preview**), lalu tambahkan:

| Variable Name | Value | Tipe |
| :--- | :--- | :--- |
| `SUPABASE_URL` | `https://supabase.domain-anda.com` | Text |
| `SUPABASE_SERVICE_ROLE_KEY` | `eyJhbGci...` (Service Role Key Supabase Anda) | **Secret** |
| `JWT_SECRET` | String acak minimal 32 karakter | **Secret** |

Setelah menyimpan Environment Variables, lakukan **Retry deployment** (atau deploy ulang) agar Pages Functions membaca konfigurasi terbaru.

---

## 4. Pengujian Lokal (Opsional)
- **Mode SQLite Lokal (tanpa Supabase):** `npm start` (menjalankan Express + SQLite di `server/index.js`).
- **Mode Cloudflare Pages + Supabase Lokal:**
  Buat file `.dev.vars` di root proyek berisi `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, dan `JWT_SECRET`, lalu jalankan:
  ```powershell
  npm run build
  npx wrangler pages dev dist
  ```
