const { execFile } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const cors = require('cors');
const express = require('express');
const webpmux = require('node-webpmux');
const pino = require('pino');
const QRCode = require('qrcode');
const { createStore, fetchLatestWaWebVersion, WaClient } = require('zapo-js');
const { createSqliteStore } = require('@zapo-js/store-sqlite');

const execFileAsync = promisify(execFile);
const webp = webpmux.default || webpmux;

let ffmpegPath = 'ffmpeg';
try {
  ffmpegPath = require('ffmpeg-static') || 'ffmpeg';
} catch {
  ffmpegPath = 'ffmpeg';
}

const PORT = Number(process.env.PORT || 3001);
const BOT_API_TOKEN = (process.env.BOT_API_TOKEN || '').trim();
const SESSION_DIR = path.join(__dirname, 'zapo_session');
const DB_PATH = path.join(SESSION_DIR, 'zapo.sqlite');
const MIME_AUDIO_STIKER = 'audio/ogg; codecs=opus';
const MAX_ANIMATED_WEBP_BYTES = Math.floor(500 * 1024 * 0.92); // ~460 KB safe target

let client = null;
let connectionStatus = 'connecting';
let currentQrDataUrl = null;
let connectedUser = null;
let ffmpegAvailable = false;
let cachedWaVersion = null;

function tmpFile(ext) {
  return path.join(os.tmpdir(), `stikerwa-${Date.now()}-${Math.random().toString(16).slice(2)}.${ext}`);
}

function decodeBase64Payload(raw) {
  const str = String(raw || '');
  const marker = ';base64,';
  const idx = str.indexOf(marker);
  const clean = idx >= 0 ? str.slice(idx + marker.length) : str;
  return Buffer.from(clean, 'base64');
}

function detectVideoExtension(buf, mimeHint = '') {
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'webm';
  }
  if (buf.length >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return 'mp4';
  }
  return String(mimeHint).includes('webm') ? 'webm' : 'mp4';
}

async function detectFfmpeg() {
  try {
    await execFileAsync(ffmpegPath, ['-version']);
    ffmpegAvailable = true;
  } catch {
    ffmpegAvailable = false;
  }
}

function normalizeDigits(rawInput) {
  let digits = (rawInput || '').replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  return digits;
}

const CHANNEL_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?whatsapp\.com\/channel\/([\w-]+)/i;
const CHANNEL_JID_REGEX = /(\d+@newsletter)/i;
const ALLOWED_CHANNEL_ROLES = new Set(['ADMIN', 'OWNER']);

function normalizePhoneToJid(rawInput, selfUserId) {
  const input = (rawInput || '').trim();
  if (!input || input === 'self') {
    if (!selfUserId) return null;
    const baseDigits = selfUserId.split(':')[0].split('@')[0];
    return `${baseDigits}@s.whatsapp.net`;
  }
  if (input.includes('@s.whatsapp.net') || input.includes('@g.us') || input.includes('@lid')) {
    return input;
  }
  const digits = normalizeDigits(input);
  return digits ? `${digits}@s.whatsapp.net` : null;
}

async function resolveTargetRecipient(rawInput, selfUserId) {
  const input = (rawInput || '').trim();
  const linkMatch = input.match(CHANNEL_LINK_REGEX);
  const jidMatch = input.match(CHANNEL_JID_REGEX);

  if (linkMatch || jidMatch) {
    const info = linkMatch
      ? await client.newsletter.fetchByInvite(linkMatch[1])
      : await client.newsletter.fetch(jidMatch[1]);

    if (!info?.jid) {
      throw new Error('Saluran WhatsApp tidak ditemukan. Periksa kembali link atau ID saluran.');
    }
    if (info.viewerRole && !ALLOWED_CHANNEL_ROLES.has(info.viewerRole)) {
      throw new Error(
        `Akun WA Anda bukan admin/owner di saluran "${info.name || info.jid}" (peran: ${info.viewerRole}).`,
      );
    }
    return {
      isChannel: true,
      jid: info.jid,
      label: info.name || info.jid,
    };
  }

  const jid = normalizePhoneToJid(input, selfUserId);
  if (!jid) {
    throw new Error('Nomor tujuan atau link saluran WhatsApp tidak valid.');
  }
  return {
    isChannel: false,
    jid,
    label: jid,
  };
}

function fieldMedia(up, mimetype) {
  return {
    url: up.url,
    directPath: up.directPath,
    mediaKey: up.mediaKey,
    fileSha256: up.fileSha256,
    fileEncSha256: up.fileEncSha256,
    fileLength: up.fileLength,
    mediaKeyTimestamp: up.mediaKeyTimestamp,
    mimetype,
  };
}

async function getAnimatedWebpDuration(webpBuffer) {
  try {
    const img = new webp.Image();
    await img.load(webpBuffer);
    const frames = img.frames || [];
    const totalMs = frames.reduce((acc, f) => acc + (f.delay || 0), 0);
    return {
      isAnimated: Boolean(img.hasAnim || frames.length > 1),
      durationSec: totalMs > 0 ? totalMs / 1000 : 0,
    };
  } catch {
    return { isAnimated: false, durationSec: 0 };
  }
}

/**
 * Wraps a static WebP photo into a 2-frame animated WebP lasting `seconds`
 * so WhatsApp Sound Sticker treats it as an animated sound sticker (Resbot GAMBAR_ANIMASI).
 */
async function wrapStaticWebpAsAnimated(webpBuffer, seconds) {
  const frame = await webp.Image.generateFrame({
    buffer: webpBuffer,
    delay: Math.max(250, Math.round((Math.max(1, seconds) * 1000) / 2)),
  });
  return await webp.Image.save(null, {
    width: 512,
    height: 512,
    frames: [frame, { ...frame }],
    loops: 0,
    bgColor: [0, 0, 0, 0],
  });
}

/**
 * Extracts audio from MP4/WebM/WAV into OGG/Opus mono 48kHz with asetpts=N/SR/TB
 * (fixes negative PTS on AAC tracks that prevent WhatsApp from playing Sound Stickers).
 */
async function extractOpusAudio(inputBuffer, inputExt, maxSeconds = 30, startSec = 0) {
  const inPath = tmpFile(inputExt);
  const outPath = tmpFile('ogg');
  await fsp.writeFile(inPath, inputBuffer);

  try {
    const args = ['-y'];
    if (startSec > 0) {
      args.push('-ss', String(startSec));
    }
    args.push(
      '-i',
      inPath,
      '-vn',
      '-af',
      'asetpts=N/SR/TB',
      '-c:a',
      'libopus',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-b:a',
      '64k',
      '-t',
      String(maxSeconds),
      '-f',
      'ogg',
      outPath,
    );
    await execFileAsync(ffmpegPath, args);

    if (!fs.existsSync(outPath)) return null;
    const oggBuffer = await fsp.readFile(outPath);
    if (!oggBuffer.length) return null;

    // Estimate duration via ffprobe/ffmpeg stderr or fallback to maxSeconds
    let durationSec = maxSeconds;
    try {
      await execFileAsync(ffmpegPath, ['-i', outPath]);
    } catch (probeErr) {
      const stderr = String(probeErr?.stderr || '');
      const match = stderr.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (match) {
        durationSec = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      }
    }

    return {
      oggBuffer,
      durationSec,
      seconds: Math.max(1, Math.round(durationSec)),
    };
  } catch (err) {
    const msg = String(err?.stderr || err?.message || err);
    if (/does not contain any stream|matches no streams|no audio/i.test(msg)) {
      return null;
    }
    throw err;
  } finally {
    await fsp.rm(inPath, { force: true }).catch(() => {});
    await fsp.rm(outPath, { force: true }).catch(() => {});
  }
}

/**
 * Encodes an input video (MP4/WebM) into a 512x512 animated WebP sticker <= 460 KB
 * using Resbot's progressive fps/quality/duration ladder.
 */
async function encodeVideoToAnimatedWebp(inputBuffer, inputExt, requestedSeconds = 10) {
  const inPath = tmpFile(inputExt);
  await fsp.writeFile(inPath, inputBuffer);

  const presets = [
    { fps: 15, q: 50, dur: requestedSeconds },
    { fps: 15, q: 35, dur: requestedSeconds },
    { fps: 12, q: 35, dur: requestedSeconds },
    { fps: 12, q: 20, dur: requestedSeconds },
    { fps: 10, q: 20, dur: requestedSeconds },
    { fps: 10, q: 10, dur: requestedSeconds },
    { fps: 10, q: 10, dur: Math.min(requestedSeconds, 6) },
    { fps: 10, q: 10, dur: Math.min(requestedSeconds, 4) },
    { fps: 10, q: 8, dur: Math.min(requestedSeconds, 3) },
  ];

  try {
    let smallest = null;
    for (const p of presets) {
      const outPath = tmpFile('webp');
      try {
        await execFileAsync(ffmpegPath, [
          '-y',
          '-i',
          inPath,
          '-vcodec',
          'libwebp',
          '-vf',
          `crop='min(iw,ih)':'min(iw,ih)',scale=512:512,fps=${p.fps},format=yuva420p`,
          '-lossless',
          '0',
          '-q:v',
          String(p.q),
          '-compression_level',
          '6',
          '-loop',
          '0',
          '-t',
          String(Math.max(1, p.dur)),
          '-an',
          '-fps_mode',
          'passthrough',
          outPath,
        ]);

        const buf = await fsp.readFile(outPath);
        if (!smallest || buf.length < smallest.length) smallest = buf;
        if (buf.length > 0 && buf.length <= MAX_ANIMATED_WEBP_BYTES) {
          const info = await getAnimatedWebpDuration(buf);
          return {
            webpBuffer: buf,
            durationSec: info.durationSec > 0 ? info.durationSec : p.dur,
          };
        }
      } finally {
        await fsp.rm(outPath, { force: true }).catch(() => {});
      }
    }

    if (smallest && smallest.length <= 500 * 1024) {
      const info = await getAnimatedWebpDuration(smallest);
      return {
        webpBuffer: smallest,
        durationSec: info.durationSec > 0 ? info.durationSec : 3,
      };
    }

    throw new Error(
      `Video terlalu berat (${Math.round((smallest?.length || 0) / 1024)} KB, batas WA 500 KB). Potong durasi video lebih pendek.`,
    );
  } finally {
    await fsp.rm(inPath, { force: true }).catch(() => {});
  }
}

/**
 * Encodes video (plus optional fallback audio buffer) into a WhatsApp-ready 512x512 1:1
 * H.264/AAC MP4 video with sound so it plays reliably with audio toggle in Channels and Chats.
 */
async function encodeVideoToSquareMp4(
  videoBuffer,
  videoExt,
  maxSeconds = 10,
  extraAudioBuffer = null,
  extraAudioExt = 'wav',
  extraStartSec = 0,
) {
  const inVideoPath = tmpFile(videoExt);
  const outMp4Path = tmpFile('mp4');
  let inAudioPath = null;
  await fsp.writeFile(inVideoPath, videoBuffer);

  try {
    const args = ['-y', '-i', inVideoPath];
    if (extraAudioBuffer) {
      inAudioPath = tmpFile(extraAudioExt);
      await fsp.writeFile(inAudioPath, extraAudioBuffer);
      if (extraStartSec > 0) {
        args.push('-ss', String(extraStartSec));
      }
      args.push('-i', inAudioPath);
    }

    args.push(
      '-vf',
      'scale=512:512:force_original_aspect_ratio=increase,crop=512:512',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-pix_fmt',
      'yuv420p',
    );

    if (inAudioPath) {
      args.push(
        '-map',
        '0:v:0',
        '-map',
        '1:a:0?',
        '-af',
        'asetpts=N/SR/TB',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '1',
        '-shortest',
      );
    } else {
      args.push('-af', 'asetpts=N/SR/TB', '-c:a', 'aac', '-b:a', '96k', '-ac', '1');
    }

    args.push('-t', String(Math.max(1, maxSeconds)), '-movflags', '+faststart', outMp4Path);

    try {
      await execFileAsync(ffmpegPath, args);
    } catch {
      // Retry video-only if input stream had no audio at all
      await execFileAsync(ffmpegPath, [
        '-y',
        '-i',
        inVideoPath,
        '-vf',
        'scale=512:512:force_original_aspect_ratio=increase,crop=512:512',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-t',
        String(Math.max(1, maxSeconds)),
        '-movflags',
        '+faststart',
        outMp4Path,
      ]);
      const silentMp4 = await fsp.readFile(outMp4Path);
      return { mp4Buffer: silentMp4, hasAudio: false };
    }

    const mp4Buffer = await fsp.readFile(outMp4Path);
    return { mp4Buffer, hasAudio: true };
  } finally {
    await fsp.rm(inVideoPath, { force: true }).catch(() => {});
    await fsp.rm(outMp4Path, { force: true }).catch(() => {});
    if (inAudioPath) await fsp.rm(inAudioPath, { force: true }).catch(() => {});
  }
}

async function resolveWaVersion() {
  if (cachedWaVersion) return cachedWaVersion;
  try {
    const latest = await fetchLatestWaWebVersion({ timeoutMs: 10000 });
    cachedWaVersion = latest.version;
  } catch {
    // Use zapo-js bundled version
  }
  return cachedWaVersion || undefined;
}

async function startWhatsApp() {
  connectionStatus = 'connecting';
  currentQrDataUrl = null;
  connectedUser = null;

  await fsp.mkdir(SESSION_DIR, { recursive: true });
  const version = await resolveWaVersion();

  const store = createStore({
    backends: {
      sqlite: createSqliteStore({ path: DB_PATH, driver: 'auto' }),
    },
    providers: {
      auth: 'sqlite',
      signal: 'sqlite',
      preKey: 'sqlite',
      session: 'sqlite',
      identity: 'sqlite',
      senderKey: 'sqlite',
      appState: 'sqlite',
      privacyToken: 'sqlite',
      messages: 'none',
      threads: 'sqlite',
      contacts: 'none',
    },
  });

  client = new WaClient(
    {
      store,
      sessionId: 'default',
      ...(version ? { version } : {}),
      auth: {
        deviceBrowser: 'chrome',
        deviceOsDisplayName: 'Ubuntu',
      },
      connectTimeoutMs: 30000,
      iqTimeoutMs: 30000,
      nodeQueryTimeoutMs: 30000,
      signalFetchKeyBundlesTimeoutMs: 30000,
      history: { enabled: false },
      keepAliveIntervalMs: 20000,
      markOnlineOnConnect: false,
    },
    pino({ level: 'silent' }),
  );

  client.on('auth_qr', async ({ qr }) => {
    connectionStatus = 'qr';
    connectedUser = null;
    try {
      currentQrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 280 });
    } catch {
      currentQrDataUrl = null;
    }
    console.log('QR code siap. Scan lewat WhatsApp HP atau melalui web StikerWA.');
  });

  client.on('auth_paired', ({ credentials }) => {
    if (credentials?.meJid) {
      connectedUser = {
        id: credentials.meJid,
        name: credentials.pushName || 'Akun WhatsApp',
      };
    }
  });

  client.on('connection', async (event) => {
    if (event.status === 'open') {
      connectionStatus = 'connected';
      currentQrDataUrl = null;
      const creds = client.getCredentials?.() ?? client.auth?.getCurrentCredentials?.() ?? null;
      connectedUser = {
        id: creds?.meJid || connectedUser?.id || '',
        name: creds?.pushName || connectedUser?.name || 'Akun WhatsApp',
      };
      console.log(`Terhubung ke WhatsApp sebagai ${connectedUser.name} (${connectedUser.id})`);
      return;
    }

    connectionStatus = 'disconnected';
    connectedUser = null;
    currentQrDataUrl = null;

    if (event.isLogout) {
      console.log('Sesi WhatsApp logout. Membersihkan sesi dan menyiapkan QR baru...');
      await fsp.rm(SESSION_DIR, { recursive: true, force: true }).catch(() => {});
      setTimeout(() => void startWhatsApp(), 1000);
    } else {
      console.log(`Koneksi terputus (${event.reason || 'unknown'}), menyambung ulang...`);
      setTimeout(() => void startWhatsApp(), 2000);
    }
  });

  client.connect().catch((err) => {
    console.error('Gagal menyambung WhatsApp:', err?.message || err);
  });
}

async function sendSoundSticker(target, webpBuffer, isAnimated, audioResult) {
  let audioMessage;
  if (audioResult?.oggBuffer) {
    const upAudio = await client.message.upload(audioResult.oggBuffer, {
      type: 'audio',
      mimetype: MIME_AUDIO_STIKER,
    });

    audioMessage = {
      ...fieldMedia(upAudio, MIME_AUDIO_STIKER),
      seconds: audioResult.seconds,
      ptt: false,
      ...(upAudio.streamingSidecar ? { streamingSidecar: upAudio.streamingSidecar } : {}),
    };
  }

  if (target.isChannel) {
    await client.newsletter.send(target.jid, {
      type: 'sticker',
      media: webpBuffer,
      mimetype: 'image/webp',
      width: 512,
      height: 512,
      isAnimated: Boolean(isAnimated),
      ...(audioMessage ? { audioMessage } : {}),
    });
    return { audioSent: Boolean(audioMessage) };
  }

  if (audioMessage) {
    const upSticker = await client.message.upload(webpBuffer, {
      type: 'sticker',
      mimetype: 'image/webp',
    });

    const stickerMessage = {
      ...fieldMedia(upSticker, 'image/webp'),
      width: 512,
      height: 512,
      isAnimated: true,
      audioMessage,
    };

    await client.message.send(target.jid, { stickerMessage });
    return { audioSent: true };
  }

  await client.message.send(target.jid, {
    type: 'sticker',
    media: webpBuffer,
    mimetype: 'image/webp',
    width: 512,
    height: 512,
    isAnimated: Boolean(isAnimated),
  });
  return { audioSent: false };
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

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
    if (!client) {
      return res.status(400).json({
        success: false,
        error: 'Client WhatsApp belum siap. Coba lagi beberapa detik.',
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
    const code = await client.auth.requestPairingCode(digits);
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
    if (client && connectionStatus === 'connected') {
      await client.logout().catch(() => {});
    } else if (client) {
      await client.disconnect().catch(() => {});
    }
    await fsp.rm(SESSION_DIR, { recursive: true, force: true }).catch(() => {});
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
    if (!client || connectionStatus !== 'connected') {
      return res.status(400).json({
        success: false,
        error: 'Akun WhatsApp belum terhubung. Scan QR atau masukkan kode tautan terlebih dahulu.',
      });
    }

    const {
      to,
      sendMode,
      stickerBase64,
      videoBase64,
      videoMime,
      width,
      height,
      seconds,
      jpegThumbnailBase64,
      audioBase64,
      sourceAudioBase64,
      sourceAudioMime,
      trimStart,
    } = req.body || {};
    if (!stickerBase64 && !videoBase64) {
      return res.status(400).json({
        success: false,
        error: 'Data stiker WebP atau video MP4 tidak ditemukan.',
      });
    }

    const creds = client.getCredentials?.() ?? client.auth?.getCurrentCredentials?.() ?? null;
    const target = await resolveTargetRecipient(to, creds?.meJid || connectedUser?.id);
    const useSquareVideoMode = sendMode !== 'sound-sticker';

    // Path 1: Video input
    if (videoBase64 && typeof videoBase64 === 'string') {
      if (!ffmpegAvailable) {
        return res.status(500).json({
          success: false,
          error: 'FFmpeg tidak tersedia di server bot untuk memproses stiker video.',
        });
      }
      const videoBuffer = decodeBase64Payload(videoBase64);
      const inExt = detectVideoExtension(videoBuffer, videoMime);
      const maxDur = Math.min(30, Math.max(2, Number(seconds) || 10));

      let extraAudioBuf = null;
      let extraAudioExt = 'wav';
      let extraStart = 0;
      if (audioBase64 && typeof audioBase64 === 'string') {
        extraAudioBuf = decodeBase64Payload(audioBase64);
        extraAudioExt = 'wav';
      } else if (sourceAudioBase64 && typeof sourceAudioBase64 === 'string') {
        extraAudioBuf = decodeBase64Payload(sourceAudioBase64);
        extraAudioExt = detectVideoExtension(extraAudioBuf, sourceAudioMime || 'video/mp4');
        extraStart = Math.max(0, Number(trimStart) || 0);
      }

      if (useSquareVideoMode) {
        const { mp4Buffer, hasAudio } = await encodeVideoToSquareMp4(
          videoBuffer,
          inExt,
          maxDur,
          extraAudioBuf,
          extraAudioExt,
          extraStart,
        );

        const videoPayload = {
          type: 'video',
          media: mp4Buffer,
          mimetype: 'video/mp4',
          width: Number(width) || 512,
          height: Number(height) || 512,
          seconds: Math.max(1, Math.round(maxDur)),
        };
        if (jpegThumbnailBase64 && typeof jpegThumbnailBase64 === 'string') {
          videoPayload.jpegThumbnail = decodeBase64Payload(jpegThumbnailBase64);
        }

        if (target.isChannel) {
          await client.newsletter.send(target.jid, videoPayload);
        } else {
          await client.message.send(target.jid, videoPayload);
        }

        const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
        return res.json({
          success: true,
          toJid: target.jid,
          audioSent: hasAudio,
          note: hasAudio
            ? `Video Stiker 1:1 bersuara dikirim ke ${destText}.`
            : `Video 1:1 dikirim ke ${destText} (tanpa trek audio).`,
        });
      }

      const { webpBuffer, durationSec } = await encodeVideoToAnimatedWebp(
        videoBuffer,
        inExt,
        maxDur,
      );
      let audioResult = await extractOpusAudio(videoBuffer, inExt, durationSec);
      if (!audioResult && extraAudioBuf) {
        audioResult = await extractOpusAudio(extraAudioBuf, extraAudioExt, durationSec, extraStart);
      }

      const { audioSent } = await sendSoundSticker(target, webpBuffer, true, audioResult);
      console.log(
        `[SEND] mode=sound-sticker target=${target.jid} channel=${target.isChannel} webp=${webpBuffer.length}B audio=${audioSent ? `${audioResult.seconds}s` : 'none'}`,
      );
      const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
      return res.json({
        success: true,
        toJid: target.jid,
        audioSent,
        note: audioSent
          ? `Sound Sticker (stiker animasi bersuara) dikirim ke ${destText}.`
          : `Stiker animasi dikirim ke ${destText} (video tanpa trek audio).`,
      });
    }

    // Path 2: Photo WebP (with optional custom WAV audio -> Sound Sticker)
    let webpBuffer = decodeBase64Payload(stickerBase64);
    let audioResult = null;
    let isAnimated = false;

    if (audioBase64 && typeof audioBase64 === 'string' && ffmpegAvailable) {
      const wavBuffer = decodeBase64Payload(audioBase64);
      audioResult = await extractOpusAudio(wavBuffer, 'wav', 30);
      if (audioResult) {
        webpBuffer = await wrapStaticWebpAsAnimated(webpBuffer, audioResult.seconds);
        isAnimated = true;
      }
    } else {
      const info = await getAnimatedWebpDuration(webpBuffer);
      isAnimated = info.isAnimated;
    }

    const { audioSent } = await sendSoundSticker(target, webpBuffer, isAnimated, audioResult);
    const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
    return res.json({
      success: true,
      toJid: target.jid,
      audioSent,
      note: audioSent
        ? `Sound Sticker (stiker bersuara) dikirim ke ${destText}.`
        : `Stiker dikirim ke ${destText}.`,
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
  console.log(`Server Bot StikerWA (zapo-js) berjalan di http://localhost:${PORT}`);
  console.log(`Status FFmpeg: ${ffmpegAvailable ? 'Tersedia (ffmpeg-static)' : 'Tidak ditemukan'}`);
  void startWhatsApp();
});
