# Pustaka Digital — Online Library (HTML + Cloudflare Workers + R2 + Neon)

Aplikasi perpustakaan dalam talian lengkap dengan paparan **Galeri Gambar**, pemain **Soundtrack & Lagu**, dan pembaca **Buku / Dokumen PDF**.

## Ciri-ciri Utama
- **Paparan Galeri Gambar**: Grid gambar dengan pratonton lightbox, album gambar, carian, *like*, dan komen.
- **Soundtrack & Pemain Audio**: Pemain audio terapung di bahagian bawah (*next/prev*, *seek*, *volume*) serta ciptaan senarai main **Soundtrack**.
- **Buku / Dokumen PDF**: Pembaca PDF terbina dalam pelayar serta muat turun terus dari Cloudflare R2.
- **Pendaftaran Pengguna & Superadmin**:
  - Pengguna pertama yang mendaftar **atau** emel yang sepadan dengan `SUPERADMIN_EMAIL` automatik menjadi **Superadmin**.
  - Panel Superadmin untuk mengurus pengguna (naik taraf/turun taraf peranan, sekat/aktifkan, padam) serta moderasi semua kandungan.
- **Profil & Studio Pengguna**: Edit profil & avatar, muat naik gambar/audio/PDF, edit & padam kandungan sendiri, cipta **Album** dan **Soundtrack**.
- **Interaksi Sosial**: *Like* dan komen pada setiap item kandungan.

## Struktur Projek
- `public/` — Antara muka HTML, CSS, dan JavaScript (`index.html`, `styles.css`, `js/app.js`, `js/api.js`, `js/player.js`)
- `src/` — API Cloudflare Worker (`index.js`, `lib/auth.js`, `lib/db.js`, `lib/http.js`, `routes/*.js`)
- `schema.sql` — Skema pangkalan data PostgreSQL untuk Neon
- `wrangler.toml` — Konfigurasi Cloudflare Worker, Static Assets, dan R2 Bucket
- `docs/github-actions-deploy.yml.example` — Templat GitHub Actions untuk auto-deploy ke Cloudflare (salin ke `.github/workflows/deploy.yml` jika mahu CI/CD)

---

## Langkah Pemasangan & Deploy

### 1. Pasang Kebergantungan (Perlu Node.js 20+ & Git)
```bash
npm install
```

### 2. Sediakan Pangkalan Data Neon (PostgreSQL)
1. Cipta projek baru di [Neon](https://neon.tech) dan salin **Connection String** (`postgresql://...`).
2. Pilihan: Jalankan kandungan fail `schema.sql` dalam **Neon SQL Editor** (Worker juga akan cuba mengesahkan skema secara automatik pada permintaan pertama).

### 3. Sediakan Cloudflare R2 & Secrets
Log masuk ke Wrangler dan cipta bucket R2:
```bash
npx wrangler login
npx wrangler r2 bucket create pustaka-media
```

Kemaskini `SUPERADMIN_EMAIL` dalam `wrangler.toml` kepada emel anda, kemudian tetapkan rahsia (*secrets*):
```bash
npx wrangler secret put DATABASE_URL
npx wrangler secret put JWT_SECRET
npx wrangler secret put SUPERADMIN_SETUP_KEY
```
*(Gunakan rentetan rawak sekurang-kurangnya 32 aksara untuk `JWT_SECRET`.)*

### 4. Uji Secara Setempat (Pilihan)
Salin `.dev.vars.example` kepada `.dev.vars`, isi nilai sebenar, kemudian jalankan:
```bash
npm run dev
```

### 5. Deploy ke Cloudflare Workers
```bash
npm run deploy
```

### 6. Push Kod ke GitHub
```bash
git init
git add .
git commit -m "Initial commit: Pustaka Digital online library"
git branch -M main
git remote add origin https://github.com/<USERNAME>/<REPO>.git
git push -u origin main
```
Untuk auto-deploy setiap kali push ke `main`, tambah `CLOUDFLARE_API_TOKEN` dan `CLOUDFLARE_ACCOUNT_ID` dalam **GitHub Repo Settings → Secrets and variables → Actions**.
