import UPNG from 'upng-js';
import {
  DEFAULT_EDIT_CONFIG,
  GeneratedSticker,
  StickerEditConfig,
  WA_ANIMATED_MAX_BYTES,
  WA_MAX_VIDEO_SECONDS,
  WA_STATIC_MAX_BYTES,
  WA_STICKER_SIZE,
} from '../types/sticker';
import { extractAudioClipFromMedia } from './audioExtractor';
import { canvasToWebpBlob, generateStaticStickerWebp } from './canvasRenderer';
import { AnimatedWebpFrame, muxAnimatedWebp } from './webpMuxer';

export interface LineStickerItem {
  id: string;
  width: number;
  height: number;
  staticUrl: string;
  fallbackStaticUrl: string;
  animatedUrl?: string;
  fallbackAnimatedUrl?: string;
  soundUrl?: string;
  fallbackSoundUrl?: string;
  previewUrl: string;
}

export interface LineStickerPack {
  productId: string;
  title: string;
  author: string;
  stickerResourceType: string;
  hasAnimation: boolean;
  hasSound: boolean;
  trayIconUrl: string;
  stickers: LineStickerItem[];
}

const LINE_ID_PATTERNS = [
  /store\.line\.me\/stickershop\/product\/(\d{3,12})/i,
  /line\.me\/S\/sticker\/(\d{3,12})/i,
  /stickershop\.line-scdn\.net\/stickershop\/v1\/product\/(\d{3,12})/i,
  /stickershop\/(?:product|v1\/product)\/(\d{3,12})/i,
  /^\s*(\d{3,12})\s*$/,
];

const LINE_CDN_BASE = 'https://stickershop.line-scdn.net/stickershop/v1';

export function extractLineProductId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;
  for (const pattern of LINE_ID_PATTERNS) {
    const match = trimmed.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function pickLocalizedText(
  map: Record<string, string> | string | undefined,
  fallback: string,
): string {
  if (typeof map === 'string') return map.trim() || fallback;
  if (!map || typeof map !== 'object') return fallback;
  return (
    map.id ||
    map.en ||
    map.ja ||
    Object.values(map).find((v) => typeof v === 'string' && v.trim().length > 0) ||
    fallback
  ).trim();
}

export async function resolveLineProductId(rawInput: string, botUrl?: string): Promise<string> {
  const direct = extractLineProductId(rawInput);
  if (direct) return direct;

  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Tempel link paket stiker LINE terlebih dahulu.');
  }

  const encoded = encodeURIComponent(trimmed);
  const candidates = ['/api/line-resolve?url=' + encoded];
  const cleanBotUrl = botUrl?.trim().replace(/\/+$/, '');
  if (cleanBotUrl) {
    candidates.push(`${cleanBotUrl}/api/line-resolve?url=${encoded}`);
  }

  for (const endpoint of candidates) {
    try {
      const res = await fetch(endpoint);
      if (!res.ok) continue;
      const data = (await res.json()) as { productId?: string };
      if (data.productId && /^\d{3,12}$/.test(data.productId)) {
        return data.productId;
      }
    } catch {
      // Try next resolver
    }
  }

  throw new Error(
    'Link LINE tidak dikenali. Gunakan link store.line.me/stickershop/product/... atau line.me/S/sticker/...',
  );
}

interface RawLineProductMeta {
  packageId?: number | string;
  title?: Record<string, string> | string;
  author?: Record<string, string> | string;
  hasAnimation?: boolean;
  hasSound?: boolean;
  stickerResourceType?: string;
  stickers?: { id: number | string; width?: number; height?: number }[];
}

export async function fetchLineStickerPack(
  rawInput: string,
  botUrl?: string,
): Promise<LineStickerPack> {
  const productId = await resolveLineProductId(rawInput, botUrl);
  const metaUrls = [
    `${LINE_CDN_BASE}/product/${productId}/android/productInfo.meta`,
    `${LINE_CDN_BASE}/product/${productId}/iphone/productInfo.meta`,
  ];

  let meta: RawLineProductMeta | null = null;
  for (const url of metaUrls) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        meta = (await res.json()) as RawLineProductMeta;
        break;
      }
    } catch {
      // Try next variant
    }
  }

  if (!meta || !Array.isArray(meta.stickers) || meta.stickers.length === 0) {
    throw new Error(
      `Paket stiker LINE #${productId} tidak ditemukan atau tidak memiliki daftar stiker.`,
    );
  }

  const resourceType = String(meta.stickerResourceType || 'STATIC').toUpperCase();
  const hasAnimation =
    Boolean(meta.hasAnimation) || /ANIMATION|POPUP|EFFECT/i.test(resourceType);
  const hasSound = Boolean(meta.hasSound) || /SOUND/i.test(resourceType);
  const isPopup = /POPUP/i.test(resourceType);

  const stickers: LineStickerItem[] = meta.stickers.map((s) => {
    const id = String(s.id);
    const staticUrl = `${LINE_CDN_BASE}/sticker/${id}/iphone/sticker@2x.png`;
    const fallbackStaticUrl = `${LINE_CDN_BASE}/sticker/${id}/android/sticker.png`;
    const animatedUrl = hasAnimation
      ? isPopup
        ? `${LINE_CDN_BASE}/sticker/${id}/iphone/sticker_popup@2x.png`
        : `${LINE_CDN_BASE}/sticker/${id}/iphone/sticker_animation@2x.png`
      : undefined;
    const fallbackAnimatedUrl = hasAnimation
      ? isPopup
        ? `${LINE_CDN_BASE}/sticker/${id}/android/sticker_popup.png`
        : `${LINE_CDN_BASE}/sticker/${id}/android/sticker_animation.png`
      : undefined;
    const soundUrl = hasSound
      ? `${LINE_CDN_BASE}/sticker/${id}/android/sticker_sound.m4a`
      : undefined;
    const fallbackSoundUrl = hasSound
      ? `${LINE_CDN_BASE}/sticker/${id}/iphone/sticker_sound.m4a`
      : undefined;

    return {
      id,
      width: s.width || 370,
      height: s.height || 320,
      staticUrl,
      fallbackStaticUrl,
      animatedUrl,
      fallbackAnimatedUrl,
      soundUrl,
      fallbackSoundUrl,
      previewUrl: animatedUrl || staticUrl,
    };
  });

  return {
    productId,
    title: pickLocalizedText(meta.title, `Stiker LINE #${productId}`),
    author: pickLocalizedText(meta.author, 'LINE Creator'),
    stickerResourceType: resourceType,
    hasAnimation,
    hasSound,
    trayIconUrl: `${LINE_CDN_BASE}/product/${productId}/android/main.png`,
    stickers,
  };
}

async function fetchFirstBuffer(
  urls: (string | undefined)[],
  signal?: AbortSignal,
): Promise<{ buffer: ArrayBuffer; contentType: string }> {
  let lastErr: unknown;
  for (const url of urls) {
    if (!url) continue;
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) continue;
      const contentType = res.headers.get('content-type') || '';
      const buffer = await res.arrayBuffer();
      if (buffer.byteLength > 0) {
        return { buffer, contentType };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Gagal mengunduh aset stiker dari server LINE.');
}

async function loadImageFromArrayBuffer(buffer: ArrayBuffer, mime = 'image/png'): Promise<HTMLImageElement> {
  const blob = new Blob([buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Gagal membaca gambar PNG stiker LINE.'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

const LINE_STATIC_CONFIG: StickerEditConfig = {
  ...DEFAULT_EDIT_CONFIG,
  shape: 'none',
  fitMode: 'contain',
  padding: 0,
};

async function encodeApngBufferToAnimatedWebp(
  apngBuffer: ArrayBuffer,
  signal?: AbortSignal,
): Promise<{
  blob: Blob;
  qualityUsed: number;
  frameCount: number;
  durationMs: number;
  isAnimated: boolean;
}> {
  const decoded = UPNG.decode(apngBuffer);
  const rgbaFrames = UPNG.toRGBA8(decoded);

  if (!decoded.tabs.acTL || rgbaFrames.length <= 1) {
    const img = await loadImageFromArrayBuffer(apngBuffer, 'image/png');
    const staticRes = await generateStaticStickerWebp(img, LINE_STATIC_CONFIG);
    return {
      blob: staticRes.blob,
      qualityUsed: staticRes.qualityUsed,
      frameCount: 1,
      durationMs: 0,
      isAnimated: false,
    };
  }

  const srcW = decoded.width;
  const srcH = decoded.height;
  const scale = Math.min(WA_STICKER_SIZE / srcW, WA_STICKER_SIZE / srcH);
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const dx = Math.round((WA_STICKER_SIZE - drawW) / 2);
  const dy = Math.round((WA_STICKER_SIZE - drawH) / 2);

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = srcW;
  srcCanvas.height = srcH;
  const srcCtx = srcCanvas.getContext('2d');

  const frameCanvases: { canvas: HTMLCanvasElement; delayMs: number }[] = [];
  for (let i = 0; i < rgbaFrames.length; i++) {
    if (signal?.aborted) throw new DOMException('Proses dibatalkan', 'AbortError');
    const rawPixels = new Uint8ClampedArray(rgbaFrames[i]);
    if (srcCtx) {
      srcCtx.putImageData(new ImageData(rawPixels, srcW, srcH), 0, 0);
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = WA_STICKER_SIZE;
    outCanvas.height = WA_STICKER_SIZE;
    const outCtx = outCanvas.getContext('2d');
    if (outCtx) {
      outCtx.clearRect(0, 0, WA_STICKER_SIZE, WA_STICKER_SIZE);
      outCtx.drawImage(srcCanvas, dx, dy, drawW, drawH);
    }

    const delayMs = Math.max(25, decoded.frames[i]?.delay || 70);
    frameCanvases.push({ canvas: outCanvas, delayMs });
  }

  const passes: { quality: number; stride: number; maxFrames?: number }[] = [
    { quality: 0.78, stride: 1 },
    { quality: 0.62, stride: 1 },
    { quality: 0.48, stride: 1 },
    { quality: 0.36, stride: 1 },
    { quality: 0.44, stride: 2 },
    { quality: 0.3, stride: 2 },
    { quality: 0.24, stride: 3 },
    { quality: 0.18, stride: 4, maxFrames: 12 },
    { quality: 0.14, stride: 5, maxFrames: 8 },
  ];

  const safeTargetBytes = Math.floor(WA_ANIMATED_MAX_BYTES * 0.94);

  let lastResult: {
    blob: Blob;
    qualityUsed: number;
    frameCount: number;
    durationMs: number;
    isAnimated: boolean;
  } | null = null;

  for (const pass of passes) {
    if (signal?.aborted) throw new DOMException('Proses dibatalkan', 'AbortError');

    const sampled: { canvas: HTMLCanvasElement; delayMs: number }[] = [];
    for (let i = 0; i < frameCanvases.length; i += pass.stride) {
      if (pass.maxFrames && sampled.length >= pass.maxFrames) break;
      let combinedDelay = 0;
      for (let k = i; k < Math.min(frameCanvases.length, i + pass.stride); k++) {
        combinedDelay += frameCanvases[k].delayMs;
      }
      sampled.push({ canvas: frameCanvases[i].canvas, delayMs: combinedDelay });
    }
    if (sampled.length < 2 && frameCanvases.length >= 2) {
      sampled.push(frameCanvases[frameCanvases.length - 1]);
    }

    const encodedFrames: AnimatedWebpFrame[] = [];
    let totalDurationMs = 0;
    for (const item of sampled) {
      const frameBlob = await canvasToWebpBlob(item.canvas, pass.quality);
      const bytes = new Uint8Array(await frameBlob.arrayBuffer());
      encodedFrames.push({ webpBytes: bytes, durationMs: item.delayMs });
      totalDurationMs += item.delayMs;
    }

    const muxedBytes = muxAnimatedWebp(encodedFrames, WA_STICKER_SIZE, WA_STICKER_SIZE, 0);
    const blob = new Blob([muxedBytes.buffer as ArrayBuffer], { type: 'image/webp' });
    lastResult = {
      blob,
      qualityUsed: pass.quality,
      frameCount: encodedFrames.length,
      durationMs: totalDurationMs,
      isAnimated: true,
    };

    if (blob.size <= safeTargetBytes) {
      return lastResult;
    }
  }

  return lastResult!;
}

export async function convertLineItemToSticker(
  pack: LineStickerPack,
  item: LineStickerItem,
  options: { includeSound?: boolean; signal?: AbortSignal } = {},
): Promise<GeneratedSticker> {
  const { includeSound = true, signal } = options;

  let audioBlob: Blob | undefined;
  let audioPreviewUrl: string | undefined;
  let audioSizeBytes: number | undefined;
  let audioDurationMs: number | undefined;

  if (includeSound && pack.hasSound && (item.soundUrl || item.fallbackSoundUrl)) {
    try {
      const { buffer, contentType } = await fetchFirstBuffer(
        [item.soundUrl, item.fallbackSoundUrl],
        signal,
      );
      const m4aFile = new Blob([buffer], { type: contentType || 'audio/mp4' });
      const extracted = await extractAudioClipFromMedia(
        m4aFile,
        0,
        WA_MAX_VIDEO_SECONDS,
        1,
        signal,
      );
      if (extracted?.hasAudio) {
        audioBlob = extracted.blob;
        audioPreviewUrl = URL.createObjectURL(extracted.blob);
        audioSizeBytes = extracted.blob.size;
        audioDurationMs = extracted.durationMs;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Continue generating visual sticker even if sound download failed
    }
  }

  if (pack.hasAnimation && (item.animatedUrl || item.fallbackAnimatedUrl)) {
    try {
      const { buffer } = await fetchFirstBuffer(
        [
          item.animatedUrl,
          item.fallbackAnimatedUrl,
          `${LINE_CDN_BASE}/sticker/${item.id}/iphone/sticker_animation@2x.png`,
          `${LINE_CDN_BASE}/sticker/${item.id}/android/sticker_animation.png`,
        ],
        signal,
      );
      const animRes = await encodeApngBufferToAnimatedWebp(buffer, signal);
      const previewUrl = URL.createObjectURL(animRes.blob);
      return {
        id: crypto.randomUUID(),
        kind: animRes.isAnimated ? 'video' : 'image',
        name: `line-${pack.productId}-${item.id}.webp`,
        blob: animRes.blob,
        previewUrl,
        sizeBytes: animRes.blob.size,
        maxBytes: animRes.isAnimated ? WA_ANIMATED_MAX_BYTES : WA_STATIC_MAX_BYTES,
        mimeType: 'image/webp',
        fileExtension: 'webp',
        width: WA_STICKER_SIZE,
        height: WA_STICKER_SIZE,
        durationMs: animRes.durationMs || audioDurationMs,
        frameCount: animRes.frameCount,
        qualityUsed: animRes.qualityUsed,
        audioBlob,
        audioPreviewUrl,
        audioSizeBytes,
        audioDurationMs,
        hasCustomAudio: Boolean(audioBlob),
        createdAt: Date.now(),
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Fall back to static PNG if APNG unavailable
    }
  }

  const { buffer, contentType } = await fetchFirstBuffer(
    [item.staticUrl, item.fallbackStaticUrl],
    signal,
  );
  const img = await loadImageFromArrayBuffer(buffer, contentType || 'image/png');
  const { blob, qualityUsed } = await generateStaticStickerWebp(img, LINE_STATIC_CONFIG);
  const previewUrl = URL.createObjectURL(blob);

  return {
    id: crypto.randomUUID(),
    kind: 'image',
    name: `line-${pack.productId}-${item.id}.webp`,
    blob,
    previewUrl,
    sizeBytes: blob.size,
    maxBytes: WA_STATIC_MAX_BYTES,
    mimeType: 'image/webp',
    fileExtension: 'webp',
    width: WA_STICKER_SIZE,
    height: WA_STICKER_SIZE,
    durationMs: audioDurationMs,
    qualityUsed,
    audioBlob,
    audioPreviewUrl,
    audioSizeBytes,
    audioDurationMs,
    hasCustomAudio: Boolean(audioBlob),
    createdAt: Date.now(),
  };
}
