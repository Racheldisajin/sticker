const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { Boom } = require('@hapi/boom');
const {
  default: makeWASocket,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} = require('@whiskeysockets/baileys');
const cors = require('cors');
const express = require('express');
const pino = require('pino');
const QRCode = require('qrcode');

const execFileAsync = promisify(execFile);

let ffmpegPath = 'ffmpeg';
try {
  ffmpegPath = require('ffmpeg-static') || 'ffmpeg';
} catch {
  ffmpegPath = 'ffmpeg';
}

const PORT = Number(process.env.PORT || 3001);
const BOT_API_TOKEN = (process.env.BOT_API_TOKEN || '').trim();
const AUTH_DIR = path.join(__dirname, 'auth_info');

let sock = null;
let connectionStatus = 'connecting';
let currentQrDataUrl = null;
let connectedUser = null;
let ffmpegAvailable = false;

// Store recently sent/received messages so Baileys can fulfill Signal retry receipts
// (fixes "Waiting for this message. This may take a while." on linked devices / self-chat).
const messageStore = new Map();
function rememberMessage(msg) {
  const id = msg?.key?.id;
  if (!id || !msg?.message) return;
  messageStore.set(id, msg.message);
  if (messageStore.size > 500) {
    const oldestKey = messageStore.keys().next().value;
    if (oldestKey) messageStore.delete(oldestKey);
  }
}

function createMemoryCacheStore() {
  const store = new Map();
  return {
    get: (key) => store.get(key),
    set: (key, value) => store.set(key, value),
    del: (key) => store.delete(key),
    flushAll: () => store.clear(),
  };
}

const msgRetryCounterCache = createMemoryCacheStore();

async function detectFfmpeg() {
  try {
    await execFileAsync(ffmpegPath, ['-version']);
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
}

async function convertWavToOggOpus(wavBuffer) {
  const tmpId = `stikerwa-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const inPath = path.join(os.tmpdir(), `${tmpId}.wav`);
  const outPath = path.join(os.tmpdir(), `${tmpId}.ogg`);

  await fs.writeFile(inPath, wavBuffer);
  try {
    await execFileAsync(ffmpegPath, [
      '-y',
      '-i',
      inPath,
      '-c:a',
      'libopus',
      '-b:a',
      '32k',
      '-ac',
      '1',
      '-ar',
      '24000',
      outPath,
    ]);
    return await fs.readFile(outPath);
  } finally {
    await fs.rm(inPath, { force: true }).catch(() => {});
    await fs.rm(outPath, { force: true }).catch(() => {});
  }
}

function normalizeDigits(rawInput) {
  let digits = (rawInput || '').replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

function normalizePhoneToJid(rawInput, selfUserId) {
  const input = (rawInput || '').trim();
  if (!input || input === 'self') {
    if (!selfUserId) return null;
    const baseDigits = selfUserId.split(':')[0].split('@')[0];
    return `${baseDigits}@s.whatsapp.net`;
  }
  if (input.includes('@s.whatsapp.net') || input.includes('@g.us')) {
    return input;
  }
  const digits = normalizeDigits(input);
  return digits ? `${digits}@s.whatsapp.net` : null;
}

async function startWhatsApp() {
  connectionStatus = 'connecting';
  currentQrDataUrl = null;

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

  sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: true,
    browser: ['StikerWA Studio', 'Chrome', '1.0.0'],
    syncFullHistory: false,
    markOnlineOnConnect: false,
    msgRetryCounterCache,
    getMessage: async (key) => {
      if (!key?.id) return undefined;
      return messageStore.get(key.id);
    },
  });

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages || []) {
      rememberMessage(m);
    }
  });

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      connectionStatus = 'qr';
      connectedUser = null;
      try {
        currentQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 280 });
      } catch {
        currentQrDataUrl = null;
      }
      console.log('QR code siap. Scan lewat WhatsApp HP atau melalui web StikerWA.');
    }

    if (connection === 'open') {
      connectionStatus = 'connected';
      currentQrDataUrl = null;
      connectedUser = sock.user
        ? { id: sock.user.id, name: sock.user.name || 'Akun WhatsApp' }
        : { id: '', name: 'Akun WhatsApp' };
      console.log(`Terhubung ke WhatsApp sebagai ${connectedUser.name} (${connectedUser.id})`);
    }

    if (connection === 'close') {
      connectedUser = null;
      currentQrDataUrl = null;
      const statusCode =
        lastDisconnect?.error instanceof Boom
          ? lastDisconnect.error.output?.statusCode
          : lastDisconnect?.error?.output?.statusCode;
      const loggedOut = statusCode === DisconnectReason.loggedOut;

      connectionStatus = 'disconnected';
      if (!loggedOut) {
        console.log('Koneksi terputus sementara, menyambung ulang...');
        setTimeout(() => void startWhatsApp(), 2000);
      } else {
        console.log('Sesi WhatsApp logout. Menghapus auth_info dan menyiapkan QR baru...');
        await fs.rm(AUTH_DIR, { recursive: true, force: true }).catch(() => {});
        setTimeout(() => void startWhatsApp(), 1000);
      }
    }
  });
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '15mb' }));

// Optional bearer/header token protection when deployed online
app.use((req, res, next) => {
  if (!BOT_API_TOKEN) return next();
  const provided = req.header('x-bot-token') || '';
  if (provided !== BOT_API_TOKEN) {
    return res.status(401).json({ success: false, error: 'Token akses bot tidak valid.' });
  }
  return next();
});

app.get('/api/status', (_req, res) => {
  res.json({
    status: connectionStatus,
    qrDataUrl: currentQrDataUrl,
    user: connectedUser,
    ffmpegAvailable,
  });
});

app.post('/api/pairing-code', async (req, res) => {
  try {
    if (!sock) {
      return res.status(400).json({
        success: false,
        error: 'Socket WhatsApp belum siap. Coba lagi beberapa detik.',
      });
    }
    if (connectionStatus === 'connected') {
      return res.status(400).json({
        success: false,
        error: 'Akun WhatsApp sudah terhubung.',
      });
    }
    const digits = normalizeDigits(req.body?.phone);
    if (!digits || digits.length < 9) {
      return res.status(400).json({
        success: false,
        error: 'Masukkan nomor WhatsApp yang valid (misal 081234567890 atau 6281234567890).',
      });
    }
    const code = await sock.requestPairingCode(digits);
    return res.json({ success: true, code });
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err.message || 'Gagal meminta kode tautan WhatsApp.',
    });
  }
});

app.post('/api/logout', async (_req, res) => {
  try {
    if (sock && connectionStatus === 'connected') {
      await sock.logout().catch(() => {});
    }
    await fs.rm(AUTH_DIR, { recursive: true, force: true }).catch(() => {});
    connectedUser = null;
    currentQrDataUrl = null;
    connectionStatus = 'connecting';
    void startWhatsApp();
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/send-sticker', async (req, res) => {
  try {
    if (!sock || connectionStatus !== 'connected') {
      return res.status(400).json({
        success: false,
        error: 'Akun WhatsApp belum terhubung. Scan QR terlebih dahulu.',
      });
    }

    const {
      to,
      stickerBase64,
      videoBase64,
      videoMime,
      width,
      height,
      seconds,
      jpegThumbnailBase64,
      audioBase64,
    } = req.body || {};
    if (!stickerBase64 && !videoBase64) {
      return res.status(400).json({
        success: false,
        error: 'Data stiker WebP atau video MP4 tidak ditemukan.',
      });
    }

    const toJid = normalizePhoneToJid(to, sock.user?.id);
    if (!toJid) {
      return res.status(400).json({
        success: false,
        error: 'Nomor tujuan WhatsApp tidak valid.',
      });
    }

    if (videoBase64 && typeof videoBase64 === 'string') {
      let videoBuffer = Buffer.from(videoBase64, 'base64');
      let outMime = videoMime || 'video/mp4';

      if (ffmpegAvailable) {
        const tmpId = `stikerwa-vid-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const inExt = outMime.includes('webm') ? 'webm' : 'mp4';
        const inPath = path.join(os.tmpdir(), `${tmpId}.${inExt}`);
        const outPath = path.join(os.tmpdir(), `${tmpId}-out.mp4`);
        await fs.writeFile(inPath, videoBuffer);
        try {
          await execFileAsync(ffmpegPath, [
            '-y',
            '-i',
            inPath,
            '-vf',
            'scale=512:512',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            '-movflags',
            '+faststart',
            outPath,
          ]);
          videoBuffer = await fs.readFile(outPath);
          outMime = 'video/mp4';
        } catch (convErr) {
          console.warn('Transcode video fallback ke buffer asli:', convErr.message);
        } finally {
          await fs.rm(inPath, { force: true }).catch(() => {});
          await fs.rm(outPath, { force: true }).catch(() => {});
        }
      }

      const payload = {
        video: videoBuffer,
        mimetype: outMime.split(';')[0],
        width: Number(width) || 512,
        height: Number(height) || 512,
      };
      if (Number(seconds) > 0) {
        payload.seconds = Number(seconds);
      }
      if (jpegThumbnailBase64 && typeof jpegThumbnailBase64 === 'string') {
        payload.jpegThumbnail = Buffer.from(jpegThumbnailBase64, 'base64');
      }

      const sent = await sock.sendMessage(toJid, payload);
      rememberMessage(sent);
      return res.json({
        success: true,
        toJid,
        audioSent: true,
        note: 'Video stiker 1:1 bersuara dikirim ke chat WA Anda.',
      });
    }

    const webpBuffer = Buffer.from(stickerBase64, 'base64');
    const sentSticker = await sock.sendMessage(toJid, { sticker: webpBuffer });
    rememberMessage(sentSticker);

    let audioSent = false;
    let note = '';

    if (audioBase64 && typeof audioBase64 === 'string') {
      const wavBuffer = Buffer.from(audioBase64, 'base64');
      if (ffmpegAvailable) {
        const oggBuffer = await convertWavToOggOpus(wavBuffer);
        const sentAudio = await sock.sendMessage(toJid, {
          audio: oggBuffer,
          mimetype: 'audio/ogg; codecs=opus',
          ptt: true,
        });
        rememberMessage(sentAudio);
        audioSent = true;
      } else {
        const sentAudio = await sock.sendMessage(toJid, {
          audio: wavBuffer,
          mimetype: 'audio/wav',
          ptt: false,
        });
        rememberMessage(sentAudio);
        audioSent = true;
        note = 'FFmpeg belum terpasang di server bot sehingga audio dikirim sebagai WAV.';
      }
    }

    return res.json({
      success: true,
      toJid,
      audioSent,
      note,
    });
  } catch (err) {
    console.error('Gagal mengirim stiker:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Gagal mengirim stiker ke WhatsApp.',
    });
  }
});

app.listen(PORT, async () => {
  await detectFfmpeg();
  console.log(`Server Bot StikerWA berjalan di http://localhost:${PORT}`);
  console.log(`Status FFmpeg (konversi audio Opus): ${ffmpegAvailable ? 'Tersedia' : 'Tidak terpasang (fallback WAV)'}`);
  void startWhatsApp();
});
