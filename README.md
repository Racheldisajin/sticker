# StikerWA

Aplikasi web pembuat stiker WhatsApp dari foto (JPG, PNG, WebP, GIF) dan video (MP4, WebM, MOV) bersuara yang berjalan di browser dan siap di-deploy ke Vercel, dilengkapi server bot WhatsApp pendamping untuk kirim langsung ke akun WA Anda.

## Fitur Utama

- **Stiker Foto Statis (`512x512` WebP <= 100 KB)**: Kompresi otomatis menyesuaikan batas ukuran WhatsApp.
- **Stiker Video Animasi MP4 (`512x512` Animated WebP <= 500 KB)**: Trim durasi (maksimal 10 detik), atur FPS dan kecepatan putar, serta pratinjau suara video langsung di web.
- **Ekstrak Klip Audio MP4**: Mengambil audio sesuai potongan video (atau file audio MP3/WAV/OGG tambahan) menjadi `.wav` 24 kHz untuk diputar di pratinjau chat WA dan diunduh.
- **Terhubung ke Akun WA Anda (`wa-bot`)**: Scan QR WhatsApp langsung dari web dan kirim stiker (beserta klip audio) ke chat WhatsApp Anda sendiri atau nomor tujuan.
- **Paket `.wastickers`**: Bundel ZIP berisi `title.txt`, `author.txt`, `tray.png` 96x96, dan hingga 30 stiker `.webp`.

## Menjalankan Web Secara Lokal

```powershell
npm install
npm run dev
```

## Menjalankan Server Bot WA (`wa-bot`)

```powershell
cd wa-bot
npm install
npm start
```

Lihat [wa-bot/README.md](wa-bot/README.md) untuk detail penggunaan saat web sudah di-deploy ke Vercel.

## Pengujian & Build

```powershell
npm test
npm run build
```

## Deploy ke Vercel

1. Push proyek ini ke repository GitHub, lalu import di [vercel.com/new](https://vercel.com/new) (preset Vite terbaca otomatis lewat `vercel.json`).
2. Atau deploy langsung lewat CLI:

```powershell
npx vercel --prod
```
