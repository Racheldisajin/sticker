const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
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
const { NEWSLETTER_MEDIA_UPLOAD_PATHS, parseMediaConnResponse } = require('zapo-js/media');
const {
  WA_DEFAULTS,
  WA_IQ_TYPES,
  WA_NODE_TAGS,
  WA_XMLNS,
} = require('zapo-js/protocol');
const { buildIqNode } = require('zapo-js/transport');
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
const DEFAULT_BOT_PHONE = (process.env.BOT_PHONE || '085892753621').trim();
const BOT_BUILD = 7;
const SESSION_DIR = path.join(__dirname, 'zapo_session');
const DB_PATH = path.join(SESSION_DIR, 'zapo.sqlite');
const MIME_AUDIO_STIKER = 'audio/ogg; codecs=opus';
const MAX_ANIMATED_WEBP_BYTES = Math.floor(500 * 1024 * 0.92); // ~460 KB safe target

const cliArgs = process.argv.slice(2);
const SHOULD_RESET_ON_BOOT = cliArgs.includes('--reset');
const pairFlagIdx = cliArgs.findIndex((arg) => arg === '--pair' || arg.startsWith('--pair='));
const AUTO_PAIR_PHONE =
  pairFlagIdx >= 0
    ? cliArgs[pairFlagIdx].includes('=')
      ? cliArgs[pairFlagIdx].split('=')[1]
      : cliArgs[pairFlagIdx + 1] && !cliArgs[pairFlagIdx + 1].startsWith('--')
        ? cliArgs[pairFlagIdx + 1]
        : DEFAULT_BOT_PHONE
    : '';

let client = null;
let connectionStatus = 'connecting';
let currentQrDataUrl = null;
let currentPairingCode = null;
let autoPairRequested = false;
let shouldResetSession = SHOULD_RESET_ON_BOOT;
let connectedUser = null;
let ffmpegAvailable = false;
let cachedWaVersion = null;
let cachedMediaConn = null;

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

async function getAnimatedWebpInfo(webpBuffer) {
  try {
    const img = new webp.Image();
    await img.load(webpBuffer);
    const frames = img.frames || [];
    const totalMs = frames.reduce((acc, f) => acc + (f.delay || 0), 0);
    return {
      isAnimated: Boolean(img.hasAnim || frames.length > 1),
      durationSec: totalMs > 0 ? totalMs / 1000 : 0,
      width: img.width || 512,
      height: img.height || 512,
    };
  } catch {
    return { isAnimated: false, durationSec: 0, width: 512, height: 512 };
  }
}

const VP8X_FLAG_EXIF = 0x08;

function parseWebpChunks(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunks = [];
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const tag = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const end = offset + 8 + size + (size % 2);
    if (end > buf.length) return null;
    chunks.push({ tag, data: buf.subarray(offset + 8, offset + 8 + size) });
    offset = end;
  }
  return chunks.length ? chunks : null;
}

function buildWebpFromChunks(chunks) {
  const parts = [];
  for (const { tag, data } of chunks) {
    const hdr = Buffer.alloc(8);
    hdr.write(tag, 0, 'ascii');
    hdr.writeUInt32LE(data.length, 4);
    parts.push(hdr, data);
    if (data.length % 2 !== 0) parts.push(Buffer.alloc(1));
  }
  const body = Buffer.concat(parts);
  const riff = Buffer.alloc(12);
  riff.write('RIFF', 0, 'ascii');
  riff.writeUInt32LE(4 + body.length, 4);
  riff.write('WEBP', 8, 'ascii');
  return Buffer.concat([riff, body]);
}

/**
 * Attaches official WhatsApp sticker pack EXIF metadata by inserting an EXIF
 * RIFF chunk directly (preserving FFmpeg's VP8X alpha/anim flags untouched, just like Resbot).
 */
async function attachStickerExif(
  webpBuffer,
  packName = 'Stiker Harian WA',
  author = 'StikerWA',
) {
  try {
    const metadata = {
      'sticker-pack-id': 'com.stikerwa.pack',
      'sticker-pack-name': packName,
      'sticker-pack-publisher': author,
      emojis: ['🔊'],
    };
    const jsonBytes = Buffer.from(JSON.stringify(metadata), 'utf8');
    const exifHeader = Buffer.from([
      0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
    ]);
    exifHeader.writeUInt32LE(jsonBytes.length, 14);
    const exifBytes = Buffer.concat([exifHeader, jsonBytes]);

    const chunks = parseWebpChunks(webpBuffer);
    const vp8x = chunks?.find((c) => c.tag === 'VP8X');
    if (chunks && vp8x && vp8x.data.length >= 1) {
      const nextChunks = chunks.filter((c) => c.tag !== 'EXIF');
      const nextFlags = Buffer.from(vp8x.data);
      nextFlags[0] |= VP8X_FLAG_EXIF;
      vp8x.data = nextFlags;
      nextChunks.push({ tag: 'EXIF', data: exifBytes });
      return buildWebpFromChunks(nextChunks);
    }

    const img = new webp.Image();
    await img.load(webpBuffer);
    img.exif = exifBytes;
    const out = await img.save(null);
    return Buffer.isBuffer(out) ? out : Buffer.from(out);
  } catch {
    return webpBuffer;
  }
}

/**
 * Wraps a static WebP photo into a 2-frame animated WebP lasting `targetSeconds`
 * (always slightly longer than the audio) and attaches sticker EXIF.
 */
async function wrapStaticWebpAsAnimated(webpBuffer, targetSeconds) {
  const totalMs = Math.max(1000, Math.ceil(Math.max(1, targetSeconds) * 1000));
  const frame = await webp.Image.generateFrame({
    buffer: webpBuffer,
    delay: Math.max(250, Math.ceil(totalMs / 2)),
  });
  const saved = await webp.Image.save(null, {
    width: 512,
    height: 512,
    frames: [frame, { ...frame }],
    loops: 0,
    bgColor: [0, 0, 0, 0],
  });
  return await attachStickerExif(Buffer.isBuffer(saved) ? saved : Buffer.from(saved));
}

/**
 * Extracts audio from MP4/WebM/WAV into OGG/Opus mono 48kHz with asetpts=N/SR/TB
 * (fixes negative PTS on AAC tracks that prevent WhatsApp from playing Sound Stickers).
 */
async function extractOpusAudio(inputBuffer, inputExt, maxSeconds = 30, startSec = 0, speed = 1) {
  const inPath = tmpFile(inputExt);
  const outPath = tmpFile('ogg');
  await fsp.writeFile(inPath, inputBuffer);

  try {
    const safeSpeed = Math.max(0.5, Math.min(2, Number(speed) || 1));
    const safeMax = Math.max(0.4, Number(maxSeconds) || 10);
    const afFilter =
      Math.abs(safeSpeed - 1) > 0.01 ? `atempo=${safeSpeed},asetpts=N/SR/TB` : 'asetpts=N/SR/TB';

    const args = ['-y'];
    if (startSec > 0) {
      args.push('-ss', String(startSec));
    }
    args.push(
      '-i',
      inPath,
      '-vn',
      '-af',
      afFilter,
      '-c:a',
      'libopus',
      '-ac',
      '1',
      '-ar',
      '48000',
      '-b:a',
      '64k',
      '-t',
      String(safeMax),
      '-f',
      'ogg',
      outPath,
    );
    await execFileAsync(ffmpegPath, args);

    if (!fs.existsSync(outPath)) return null;
    const oggBuffer = await fsp.readFile(outPath);
    if (!oggBuffer.length) return null;

    // Estimate actual duration via ffmpeg stderr
    let durationSec = safeMax;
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
 * Detects embedded dark letterbox/pillarbox bars on source videos so stickers
 * don't inherit dark borders from screen-recorded or letterboxed clips.
 */
async function detectBlackBorders(inPath) {
  try {
    let stderr = '';
    try {
      const res = await execFileAsync(ffmpegPath, [
        '-hide_banner',
        '-t',
        '3',
        '-i',
        inPath,
        '-vf',
        'cropdetect=24:2:0',
        '-an',
        '-f',
        'null',
        '-',
      ]);
      stderr = String(res?.stderr || '');
    } catch (err) {
      stderr = String(err?.stderr || '');
    }
    const matches = [...stderr.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)];
    const sizeMatch = stderr.match(/Video:.*?(\d{2,5})x(\d{2,5})/);
    if (!matches.length || !sizeMatch) return '';
    const [, w, h, x, y] = matches[matches.length - 1].map(Number);
    const [W, H] = [Number(sizeMatch[1]), Number(sizeMatch[2])];
    const significant = w * h < W * H * 0.95;
    const reasonable = w >= W * 0.3 && h >= H * 0.3;
    return significant && reasonable ? `crop=${w}:${h}:${x}:${y},` : '';
  } catch {
    return '';
  }
}

/**
 * Encodes an input video (MP4/WebM) into a 512x512 animated WebP sticker <= 460 KB
 * with WhatsApp sticker EXIF metadata.
 */
async function encodeVideoToAnimatedWebp(inputBuffer, inputExt, opts = {}) {
  const { startSec = 0, requestedSeconds = 10, speed = 1, detectBorders = false } = opts;
  const safeSpeed = Math.max(0.5, Math.min(2, Number(speed) || 1));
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
    const borderCrop = detectBorders ? await detectBlackBorders(inPath) : '';
    const ptsPrefix = Math.abs(safeSpeed - 1) > 0.01 ? `setpts=PTS/${safeSpeed},` : '';

    let smallest = null;
    for (const p of presets) {
      const outPath = tmpFile('webp');
      try {
        const args = ['-y'];
        if (startSec > 0) {
          args.push('-ss', String(startSec));
        }
        args.push(
          '-i',
          inPath,
          '-vcodec',
          'libwebp',
          '-vf',
          `${ptsPrefix}${borderCrop}crop='min(iw,ih)':'min(iw,ih)',scale=512:512,fps=${p.fps},format=yuva420p`,
          '-lossless',
          '0',
          '-q:v',
          String(p.q),
          '-compression_level',
          '6',
          '-loop',
          '0',
          '-t',
          String(Math.max(0.5, p.dur)),
          '-an',
          '-fps_mode',
          'passthrough',
          outPath,
        );
        await execFileAsync(ffmpegPath, args);

        const rawBuf = await fsp.readFile(outPath);
        const buf = await attachStickerExif(rawBuf);
        if (!smallest || buf.length < smallest.length) smallest = buf;
        if (buf.length > 0 && buf.length <= MAX_ANIMATED_WEBP_BYTES) {
          const info = await getAnimatedWebpInfo(buf);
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
      const info = await getAnimatedWebpInfo(smallest);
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
  currentPairingCode = null;
  connectedUser = null;

  if (shouldResetSession) {
    shouldResetSession = false;
    console.log('Membersihkan sesi WhatsApp lama sebelum menautkan nomor bot baru...');
    await fsp.rm(SESSION_DIR, { recursive: true, force: true }).catch(() => {});
  }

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
    if (AUTO_PAIR_PHONE && !autoPairRequested) {
      const digits = normalizeDigits(AUTO_PAIR_PHONE);
      if (digits.length >= 9) {
        autoPairRequested = true;
        try {
          const code = await client.auth.requestPairingCode(digits);
          currentPairingCode = code;
          console.log('====================================================');
          console.log(`KODE TAUTAN 8 DIGIT UNTUK ${digits}: ${code}`);
          console.log('Buka WhatsApp di HP > Perangkat Tertaut > Tautkan dengan nomor telepon');
          console.log('====================================================');
        } catch (err) {
          console.error('Gagal meminta kode tautan otomatis:', err?.message || err);
        }
      }
    }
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
      currentPairingCode = null;
      autoPairRequested = false;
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
    cachedMediaConn = null;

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

async function getPlaintextMediaConn() {
  if (cachedMediaConn && Date.now() + 30000 < cachedMediaConn.expiresAtMs) {
    return cachedMediaConn;
  }
  const iq = buildIqNode(WA_IQ_TYPES.SET, WA_DEFAULTS.HOST_DOMAIN, WA_XMLNS.MEDIA, [
    { tag: WA_NODE_TAGS.MEDIA_CONN, attrs: {} },
  ]);
  const resp = await client.lowlevel.query(iq);
  cachedMediaConn = parseMediaConnResponse(resp, Date.now());
  return cachedMediaConn;
}

async function uploadNewsletterAudioPlaintext(oggBuffer, mimetype) {
  const bytes = oggBuffer instanceof Uint8Array ? oggBuffer : new Uint8Array(oggBuffer);
  const fileSha256 = crypto.createHash('sha256').update(bytes).digest();
  const hashToken = fileSha256.toString('base64url');
  const mediaId = crypto.randomInt(0, 281474976710655).toString(10);

  const mediaConn = await getPlaintextMediaConn();
  const host =
    mediaConn.hosts.find((h) => !h.isFallback)?.hostname ?? mediaConn.hosts[0].hostname;
  const uploadPath = NEWSLETTER_MEDIA_UPLOAD_PATHS.audio;
  const uploadUrl = `https://${host}${uploadPath}/${hashToken}?auth=${encodeURIComponent(
    mediaConn.auth,
  )}&token=${encodeURIComponent(hashToken)}&media_id=${mediaId}`;

  const res = await client.mediaTransfer.uploadStream({
    url: uploadUrl,
    method: 'POST',
    body: bytes,
    contentLength: bytes.byteLength,
    contentType: mimetype,
  });
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`Upload audio saluran WA gagal (HTTP ${res.status}).`);
  }
  const resBytes = await client.mediaTransfer.readResponseBytes(res);
  const parsed = JSON.parse(Buffer.from(resBytes).toString('utf8'));
  if (!parsed?.url || !parsed?.direct_path) {
    throw new Error('Respons upload audio saluran WA tidak valid.');
  }

  return {
    url: parsed.url,
    directPath: parsed.direct_path,
    fileSha256,
    fileLength: bytes.byteLength,
  };
}

async function encodeWebpToSquareMp4(webpBuffer, wavBuffer) {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'stikerwa-wpmp4-'));
  const outMp4Path = path.join(workDir, 'out.mp4');
  const thumbPath = path.join(workDir, 'thumb.jpg');
  const wavPath = path.join(workDir, 'audio.wav');

  try {
    await fsp.writeFile(wavPath, wavBuffer);

    let durationSec = 2;
    try {
      const { stderr } = await execFileAsync(ffmpegPath, ['-i', wavPath]).catch((err) => err);
      const match = String(stderr || '').match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      if (match) {
        const secs = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
        if (secs > 0) durationSec = Math.min(30, Math.max(0.6, secs));
      }
    } catch {
      // Keep default duration
    }

    const img = new webp.Image();
    await img.load(webpBuffer);

    if (img.hasAnim && img.frames && img.frames.length > 1) {
      const frameBuffers = await img.demux({ buffers: true });
      const concatLines = [];
      let lastPngPath = null;

      for (let i = 0; i < frameBuffers.length; i++) {
        const frameWebp = path.join(workDir, `fr_${i}.webp`);
        const framePng = path.join(workDir, `fr_${i}.png`);
        await fsp.writeFile(frameWebp, frameBuffers[i]);
        await execFileAsync(ffmpegPath, [
          '-y',
          '-i',
          frameWebp,
          '-vf',
          'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white',
          framePng,
        ]);
        const delaySec = Math.max(0.03, (img.frames[i]?.delay || 80) / 1000).toFixed(3);
        const safePath = framePng.replace(/\\/g, '/').replace(/'/g, "'\\''");
        concatLines.push(`file '${safePath}'`, `duration ${delaySec}`);
        lastPngPath = framePng;
      }

      if (lastPngPath) {
        const safeLast = lastPngPath.replace(/\\/g, '/').replace(/'/g, "'\\''");
        concatLines.push(`file '${safeLast}'`);
      }

      const listPath = path.join(workDir, 'frames.txt');
      await fsp.writeFile(listPath, concatLines.join('\n'), 'utf8');

      await execFileAsync(ffmpegPath, [
        '-y',
        '-stream_loop',
        '-1',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listPath,
        '-i',
        wavPath,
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
        '-ac',
        '1',
        '-t',
        durationSec.toFixed(2),
        '-movflags',
        '+faststart',
        outMp4Path,
      ]);

      if (lastPngPath) {
        await execFileAsync(ffmpegPath, [
          '-y',
          '-i',
          path.join(workDir, 'fr_0.png'),
          '-vf',
          'scale=252:252',
          thumbPath,
        ]).catch(() => {});
      }
    } else {
      const staticWebp = path.join(workDir, 'static.webp');
      await fsp.writeFile(staticWebp, webpBuffer);
      await execFileAsync(ffmpegPath, [
        '-y',
        '-loop',
        '1',
        '-i',
        staticWebp,
        '-i',
        wavPath,
        '-vf',
        'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=white',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-tune',
        'stillimage',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-ac',
        '1',
        '-t',
        durationSec.toFixed(2),
        '-movflags',
        '+faststart',
        outMp4Path,
      ]);
      await execFileAsync(ffmpegPath, [
        '-y',
        '-i',
        staticWebp,
        '-vf',
        'scale=252:252:force_original_aspect_ratio=decrease,pad=252:252:(ow-iw)/2:(oh-ih)/2:color=white',
        thumbPath,
      ]).catch(() => {});
    }

    const mp4Buffer = await fsp.readFile(outMp4Path);
    const jpegThumbnail = await fsp.readFile(thumbPath).catch(() => undefined);
    return { mp4Buffer, jpegThumbnail, durationSec };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function sendSoundSticker(target, webpBuffer, isAnimated, audioResult) {
  const { width, height } = await getAnimatedWebpInfo(webpBuffer);

  if (target.isChannel) {
    // Channels (Newsletters) use plaintext CDN media and do not natively play audio inside stickerMessage.
    // Send the sticker plus a playable Voice Note companion right underneath so sound works in Channels.
    let channelAudioMessage;
    if (audioResult?.oggBuffer) {
      const nlAudio = await uploadNewsletterAudioPlaintext(
        audioResult.oggBuffer,
        MIME_AUDIO_STIKER,
      );
      channelAudioMessage = {
        url: nlAudio.url,
        directPath: nlAudio.directPath,
        fileSha256: nlAudio.fileSha256,
        fileLength: nlAudio.fileLength,
        mimetype: MIME_AUDIO_STIKER,
        seconds: audioResult.seconds,
        ptt: false,
      };
    }

    await client.newsletter.send(target.jid, {
      type: 'sticker',
      media: webpBuffer,
      mimetype: 'image/webp',
      width,
      height,
      isAnimated: Boolean(channelAudioMessage || isAnimated),
      ...(channelAudioMessage ? { audioMessage: channelAudioMessage } : {}),
    });

    let channelVoiceSent = false;
    if (audioResult?.oggBuffer) {
      await client.newsletter.send(target.jid, {
        type: 'audio',
        media: audioResult.oggBuffer,
        mimetype: MIME_AUDIO_STIKER,
        seconds: audioResult.seconds,
        ptt: true,
      });
      channelVoiceSent = true;
    }

    return { audioSent: Boolean(channelAudioMessage || channelVoiceSent), channelVoiceSent };
  }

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

  if (audioMessage) {
    const upSticker = await client.message.upload(webpBuffer, {
      type: 'sticker',
      mimetype: 'image/webp',
    });

    const stickerMessage = {
      ...fieldMedia(upSticker, 'image/webp'),
      width,
      height,
      isAnimated: true,
      audioMessage,
    };

    await client.message.send(target.jid, { stickerMessage });
    return { audioSent: true, channelVoiceSent: false };
  }

  await client.message.send(target.jid, {
    type: 'sticker',
    media: webpBuffer,
    mimetype: 'image/webp',
    width,
    height,
    isAnimated: Boolean(isAnimated),
  });
  return { audioSent: false, channelVoiceSent: false };
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '100mb' }));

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
    pairingCode: currentPairingCode,
    user: connectedUser,
    ffmpegAvailable,
    botBuild: BOT_BUILD,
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
    const digits = normalizeDigits(req.body?.phone || DEFAULT_BOT_PHONE);
    if (!digits || digits.length < 9) {
      return res.status(400).json({
        success: false,
        error: 'Masukkan nomor WhatsApp yang valid (misal 081234567890 atau 6281234567890).',
      });
    }
    const code = await client.auth.requestPairingCode(digits);
    currentPairingCode = code;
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
      isOriginalSource,
      hasCustomAudio,
      width,
      height,
      seconds,
      jpegThumbnailBase64,
      audioBase64,
      sourceAudioBase64,
      sourceAudioMime,
      trimStart,
      trimEnd,
      speed,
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
      const safeStart = Math.max(0, Number(trimStart) || 0);
      const safeEnd = Number(trimEnd) || 0;
      const safeSpeed = Math.max(0.5, Math.min(2, Number(speed) || 1));
      const clipSpan = safeEnd > safeStart ? (safeEnd - safeStart) / safeSpeed : Number(seconds) || 10;
      const maxDur = Math.min(30, Math.max(0.5, clipSpan));

      let extraAudioBuf = null;
      let extraAudioExt = 'wav';
      let extraStart = 0;
      let extraSpeed = 1;
      if (audioBase64 && typeof audioBase64 === 'string') {
        extraAudioBuf = decodeBase64Payload(audioBase64);
        extraAudioExt = 'wav';
      } else if (sourceAudioBase64 && typeof sourceAudioBase64 === 'string') {
        extraAudioBuf = decodeBase64Payload(sourceAudioBase64);
        extraAudioExt = detectVideoExtension(extraAudioBuf, sourceAudioMime || 'video/mp4');
        extraStart = safeStart;
        extraSpeed = safeSpeed;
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

      const { webpBuffer, durationSec } = await encodeVideoToAnimatedWebp(videoBuffer, inExt, {
        startSec: isOriginalSource ? safeStart : 0,
        requestedSeconds: maxDur,
        speed: isOriginalSource ? safeSpeed : 1,
        detectBorders: Boolean(isOriginalSource),
      });

      // Audio MUST NOT exceed sticker duration (WhatsApp rejects playback if audio > sticker)
      const safeAudioLimit = Math.max(0.4, durationSec - 0.05);
      let audioResult = null;
      if (hasCustomAudio && extraAudioBuf) {
        audioResult = await extractOpusAudio(extraAudioBuf, extraAudioExt, safeAudioLimit, 0, 1);
      } else if (isOriginalSource) {
        audioResult = await extractOpusAudio(
          videoBuffer,
          inExt,
          safeAudioLimit,
          safeStart,
          safeSpeed,
        );
        if (!audioResult && extraAudioBuf) {
          audioResult = await extractOpusAudio(
            extraAudioBuf,
            extraAudioExt,
            safeAudioLimit,
            extraStart,
            extraSpeed,
          );
        }
      } else {
        // Canvas-edited WebM: prefer clean pre-extracted WAV / original source over MediaRecorder Opus
        if (extraAudioBuf) {
          audioResult = await extractOpusAudio(
            extraAudioBuf,
            extraAudioExt,
            safeAudioLimit,
            extraStart,
            extraSpeed,
          );
        }
        if (!audioResult) {
          audioResult = await extractOpusAudio(videoBuffer, inExt, safeAudioLimit, 0, 1);
        }
      }

      const { audioSent, channelVoiceSent } = await sendSoundSticker(
        target,
        webpBuffer,
        true,
        audioResult,
      );
      console.log(
        `[SEND] build=${BOT_BUILD} mode=sound-sticker target=${target.jid} channel=${target.isChannel} orig=${Boolean(isOriginalSource)} webp=${webpBuffer.length}B dur=${durationSec.toFixed(2)}s audio=${audioSent ? `${audioResult.durationSec.toFixed(2)}s(sec=${audioResult.seconds})` : 'none'} voice=${channelVoiceSent}`,
      );
      const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
      return res.json({
        success: true,
        toJid: target.jid,
        audioSent,
        botBuild: BOT_BUILD,
        note: channelVoiceSent
          ? `Stiker + Voice Note suara (${audioResult.durationSec.toFixed(1)} dtk) dikirim ke ${destText}.`
          : audioSent
            ? `Sound Sticker (${Math.round(webpBuffer.length / 1024)} KB, suara ${audioResult.durationSec.toFixed(1)} dtk) dikirim ke ${destText}.`
            : `Stiker animasi dikirim ke ${destText} (video tanpa trek audio).`,
      });
    }

    // Path 2: Static or Animated WebP (with optional custom/LINE WAV audio -> Sound Sticker or Video 1:1 MP4)
    const rawWebpBuffer = decodeBase64Payload(stickerBase64);
    const wavBuffer =
      audioBase64 && typeof audioBase64 === 'string' ? decodeBase64Payload(audioBase64) : null;

    if (useSquareVideoMode && wavBuffer && ffmpegAvailable) {
      const { mp4Buffer, jpegThumbnail, durationSec } = await encodeWebpToSquareMp4(
        rawWebpBuffer,
        wavBuffer,
      );
      const videoPayload = {
        type: 'video',
        media: mp4Buffer,
        mimetype: 'video/mp4',
        width: Number(width) || 512,
        height: Number(height) || 512,
        seconds: Math.max(1, Math.round(durationSec)),
        ...(jpegThumbnail ? { jpegThumbnail } : {}),
      };

      if (target.isChannel) {
        await client.newsletter.send(target.jid, videoPayload);
      } else {
        await client.message.send(target.jid, videoPayload);
      }

      const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
      console.log(
        `[SEND] build=${BOT_BUILD} mode=webp-to-video target=${target.jid} channel=${target.isChannel} mp4=${mp4Buffer.length}B dur=${durationSec.toFixed(2)}s`,
      );
      return res.json({
        success: true,
        toJid: target.jid,
        audioSent: true,
        botBuild: BOT_BUILD,
        note: `Video Stiker 1:1 bersuara (${durationSec.toFixed(1)} dtk) dikirim ke ${destText}.`,
      });
    }

    let webpBuffer = await attachStickerExif(rawWebpBuffer);
    const webpInfo = await getAnimatedWebpInfo(webpBuffer);
    let audioResult = null;
    let isAnimated = webpInfo.isAnimated;

    if (wavBuffer && ffmpegAvailable) {
      if (webpInfo.isAnimated && webpInfo.durationSec > 0 && !target.isChannel) {
        const safeAudioLimit = Math.max(0.4, webpInfo.durationSec - 0.05);
        audioResult = await extractOpusAudio(wavBuffer, 'wav', safeAudioLimit, 0, 1);
      } else {
        audioResult = await extractOpusAudio(wavBuffer, 'wav', 30, 0, 1);
        if (audioResult && !webpInfo.isAnimated) {
          webpBuffer = await wrapStaticWebpAsAnimated(webpBuffer, audioResult.durationSec + 0.25);
          isAnimated = true;
        }
      }
    }

    const { audioSent, channelVoiceSent } = await sendSoundSticker(
      target,
      webpBuffer,
      isAnimated,
      audioResult,
    );
    console.log(
      `[SEND] build=${BOT_BUILD} mode=photo-sound-sticker target=${target.jid} channel=${target.isChannel} webp=${webpBuffer.length}B audio=${audioSent ? `${audioResult.durationSec.toFixed(2)}s` : 'none'} voice=${channelVoiceSent}`,
    );
    const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
    return res.json({
      success: true,
      toJid: target.jid,
      audioSent,
      botBuild: BOT_BUILD,
      note: channelVoiceSent
        ? `Stiker + Voice Note suara (${audioResult.durationSec.toFixed(1)} dtk) dikirim ke ${destText}.`
        : audioSent
          ? `Sound Sticker (${Math.round(webpBuffer.length / 1024)} KB, suara ${audioResult.durationSec.toFixed(1)} dtk) dikirim ke ${destText}.`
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

app.post('/api/send-sticker-pack', async (req, res) => {
  try {
    if (!client || connectionStatus !== 'connected') {
      return res.status(400).json({
        success: false,
        error: 'Akun WhatsApp belum terhubung. Tautkan bot WA terlebih dahulu.',
      });
    }

    const { to, title, author, stickers, trayWebpBase64, trayPngBase64, coverJpegBase64, caption } =
      req.body || {};
    if (!Array.isArray(stickers) || stickers.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'WhatsApp mewajibkan minimal 3 stiker dalam 1 paket agar bisa diunduh dan disimpan.',
      });
    }

    const creds = client.getCredentials?.() ?? client.auth?.getCurrentCredentials?.() ?? null;
    const target = await resolveTargetRecipient(to || 'self', creds?.meJid || connectedUser?.id);

    const safeTitle = String(title || 'Paket Stiker WA').trim().slice(0, 64) || 'Paket Stiker WA';
    const safeAuthor = String(author || 'StikerWA').trim().slice(0, 64) || 'StikerWA';
    const packId = crypto.randomUUID();

    const decodedItems = [];
    for (let i = 0; i < Math.min(30, stickers.length); i++) {
      const item = stickers[i];
      if (!item?.webpBase64) continue;
      const webpBuf = decodeBase64Payload(item.webpBase64);
      const info = await getAnimatedWebpInfo(webpBuf);
      decodedItems.push({
        webpBuf,
        isAnimated: Boolean(info.isAnimated || item.isAnimated),
        emojis: Array.isArray(item.emojis) && item.emojis.length > 0 ? item.emojis : ['✨'],
      });
    }

    if (decodedItems.length < 3) {
      return res.status(400).json({
        success: false,
        error: 'Data WebP stiker valid kurang dari 3 stiker.',
      });
    }

    // WhatsApp rejects packs that mix static and animated stickers
    const anyAnimated = decodedItems.some((d) => d.isAnimated);
    const packStickers = [];
    let maxStickerBytes = 0;
    for (let i = 0; i < decodedItems.length; i++) {
      let buf = decodedItems[i].webpBuf;
      if (anyAnimated && !decodedItems[i].isAnimated) {
        buf = await wrapStaticWebpAsAnimated(buf, 1.5);
      }
      buf = await attachStickerExif(buf, safeTitle, safeAuthor);
      maxStickerBytes = Math.max(maxStickerBytes, buf.length);
      packStickers.push({
        fileName: `${String(i + 1).padStart(2, '0')}.webp`,
        media: new Uint8Array(buf),
        emojis: decodedItems[i].emojis,
        isAnimated: anyAnimated,
        isLottie: false,
        mimetype: 'image/webp',
      });
    }

    // Native WhatsApp StickerPackMessage ZIP requires a WebP tray icon matching trayIconFileName
    const trayRaw = trayWebpBase64
      ? decodeBase64Payload(trayWebpBase64)
      : trayPngBase64
        ? decodeBase64Payload(trayPngBase64)
        : null;
    const isTrayWebp =
      Boolean(trayWebpBase64) ||
      (trayRaw &&
        trayRaw.length >= 12 &&
        trayRaw.toString('ascii', 0, 4) === 'RIFF' &&
        trayRaw.toString('ascii', 8, 12) === 'WEBP');
    const trayFileName = `${packId}.webp`;
    const trayBytes = isTrayWebp ? new Uint8Array(trayRaw) : packStickers[0].media;

    const coverBytes = coverJpegBase64
      ? new Uint8Array(decodeBase64Payload(coverJpegBase64))
      : undefined;

    if (!target.isChannel && !coverBytes) {
      return res.status(400).json({
        success: false,
        error: 'Cover thumbnail paket stiker (JPEG) tidak ditemukan.',
      });
    }

    const packPayload = {
      type: 'sticker-pack',
      stickerPackId: packId,
      name: safeTitle,
      publisher: safeAuthor,
      stickers: packStickers,
      trayIcon: {
        fileName: trayFileName,
        media: trayBytes,
      },
      ...(coverBytes ? { coverThumbnail: coverBytes, thumbnailWidth: 252, thumbnailHeight: 252 } : {}),
      ...(caption ? { caption: String(caption).slice(0, 200) } : {}),
      packDescription: `${safeTitle} oleh ${safeAuthor}`,
    };

    if (target.isChannel) {
      await client.newsletter.send(target.jid, packPayload);
    } else {
      await client.message.send(target.jid, packPayload);
    }

    console.log(
      `[SEND-PACK] build=${BOT_BUILD} target=${target.jid} channel=${target.isChannel} count=${packStickers.length} anim=${anyAnimated} maxStickerKB=${Math.round(maxStickerBytes / 1024)} trayKB=${Math.round(trayBytes.byteLength / 1024)} coverKB=${coverBytes ? Math.round(coverBytes.byteLength / 1024) : 0} title="${safeTitle}"`,
    );

    const destText = target.isChannel ? `saluran "${target.label}"` : 'chat WA Anda';
    return res.json({
      success: true,
      toJid: target.jid,
      packCount: packStickers.length,
      botBuild: BOT_BUILD,
      note: `Paket "${safeTitle}" (${packStickers.length} stiker) dikirim ke ${destText}.`,
    });
  } catch (err) {
    console.error('Gagal mengirim paket stiker:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Gagal mengirim paket stiker ke WhatsApp.',
    });
  }
});

const LINE_PRODUCT_REGEX =
  /(?:store\.line\.me\/stickershop\/(?:product|showcase\/top|author)|line\.me\/S\/sticker|stickershop\.line-scdn\.net\/stickershop\/v1\/product)\/(\d{3,12})/i;

app.get('/api/line-resolve', async (req, res) => {
  const rawUrl = typeof req.query?.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).json({ error: 'Parameter url wajib diisi.' });
  }
  const direct = rawUrl.match(LINE_PRODUCT_REGEX);
  if (direct) {
    return res.json({ productId: direct[1] });
  }
  try {
    const parsed = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
    if (!/(?:^|\.)line\.me$|^(?:www\.)?lin\.ee$/i.test(parsed.hostname)) {
      return res.status(400).json({ error: 'Hanya mendukung link resmi LINE.' });
    }
    const resp = await fetch(parsed.toString(), {
      redirect: 'follow',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; StikerWA/1.0)' },
    });
    const finalMatch = resp.url.match(LINE_PRODUCT_REGEX);
    if (finalMatch) {
      return res.json({ productId: finalMatch[1] });
    }
    const html = await resp.text();
    const htmlMatch = html.match(/stickershop\/(?:product|v1\/product)\/(\d{3,12})/i);
    if (htmlMatch) {
      return res.json({ productId: htmlMatch[1] });
    }
    return res.status(404).json({ error: 'ID paket stiker LINE tidak ditemukan.' });
  } catch (err) {
    return res.status(502).json({ error: err?.message || 'Gagal membaca tautan LINE.' });
  }
});

app.listen(PORT, async () => {
  await detectFfmpeg();
  console.log(`Server Bot StikerWA (zapo-js) berjalan di http://localhost:${PORT}`);
  console.log(`Status FFmpeg: ${ffmpegAvailable ? 'Tersedia (ffmpeg-static)' : 'Tidak ditemukan'}`);
  void startWhatsApp();
});
