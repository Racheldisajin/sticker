# Server Bot WA Pendamping (wa-bot)

Server Node.js berbasis `@whiskeysockets/baileys` ini menghubungkan akun WhatsApp Anda dengan aplikasi web **StikerWA** (baik lokal maupun yang sudah di-deploy di Vercel).

## Cara Menjalankan

```powershell
cd wa-bot
npm install
npm start
```

Server berjalan di `http://localhost:3001`.

1. Buka web **StikerWA**, gulir ke bagian **Hubungkan ke Akun WhatsApp Saya**, lalu klik **Hubungkan / Scan QR**.
2. Scan QR Code dari aplikasi WhatsApp HP Anda (`Perangkat Tertaut > Tautkan Perangkat`).
3. Setelah terhubung, setiap stiker (serta klip suaranya) dapat dikirim langsung ke chat WhatsApp Anda.

## Catatan Saat Web Sudah di Vercel

Karena browser di HTTPS (Vercel) tidak bisa mengakses `http://localhost` di perangkat lain, jika ingin mengakses bot ini dari HP atau web Vercel publik:
- Jalankan tunnel HTTPS (misalnya `cloudflared tunnel --url http://localhost:3001`), atau jalankan `wa-bot` di VPS / Railway.
- Setel variabel lingkungan `BOT_API_TOKEN=rahasia-anda` sebelum menjalankan `npm start`, lalu masukkan token yang sama di kolom **Token Keamanan Bot** pada web StikerWA.
- Instal `ffmpeg` di server/komputer jika ingin audio otomatis dikonversi ke format ringan `ogg/opus` WhatsApp.
