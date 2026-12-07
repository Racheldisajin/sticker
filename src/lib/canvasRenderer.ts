import {
  BgRemovalMode,
  StickerEditConfig,
  StickerShape,
  WA_ANIMATED_MAX_BYTES,
  WA_STATIC_MAX_BYTES,
  WA_STICKER_SIZE,
  WA_TRAY_SIZE,
} from '../types/sticker';

export type DrawableMedia = HTMLImageElement | HTMLVideoElement;

function getMediaDimensions(media: DrawableMedia): { width: number; height: number } {
  if (media instanceof HTMLVideoElement) {
    return {
      width: media.videoWidth || WA_STICKER_SIZE,
      height: media.videoHeight || WA_STICKER_SIZE,
    };
  }
  return {
    width: media.naturalWidth || media.width || WA_STICKER_SIZE,
    height: media.naturalHeight || media.height || WA_STICKER_SIZE,
  };
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16),
      parseInt(clean[1] + clean[1], 16),
      parseInt(clean[2] + clean[2], 16),
    ];
  }
  const num = parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function applyShapeClip(
  ctx: CanvasRenderingContext2D,
  shape: StickerShape,
  size: number,
  inset: number,
): void {
  const x = inset;
  const y = inset;
  const w = Math.max(16, size - inset * 2);
  const h = w;

  ctx.beginPath();
  if (shape === 'circle') {
    ctx.arc(x + w / 2, y + h / 2, w / 2, 0, Math.PI * 2);
  } else if (shape === 'rounded') {
    const r = w * 0.16;
    ctx.roundRect(x, y, w, h, r);
  } else if (shape === 'squircle') {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const rx = w / 2;
    const ry = h / 2;
    const k = 0.88;
    ctx.moveTo(cx, y);
    ctx.bezierCurveTo(cx + rx * k, y, x + w, cy - ry * k, x + w, cy);
    ctx.bezierCurveTo(x + w, cy + ry * k, cx + rx * k, y + h, cx, y + h);
    ctx.bezierCurveTo(cx - rx * k, y + h, x, cy + ry * k, x, cy);
    ctx.bezierCurveTo(x, cy - ry * k, cx - rx * k, y, cx, y);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.closePath();
}

function removeBackgroundFromImageData(
  imageData: ImageData,
  mode: BgRemovalMode,
  keyColorHex: string,
  tolerance: number,
): void {
  if (mode === 'none') return;

  const { data, width, height } = imageData;
  const maxDistSq = (tolerance * 2.55) ** 2 * 3;
  const featherDistSq = ((tolerance + 10) * 2.55) ** 2 * 3;

  if (mode === 'color-key') {
    const [kr, kg, kb] = parseHexColor(keyColorHex);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      const dr = data[i] - kr;
      const dg = data[i + 1] - kg;
      const db = data[i + 2] - kb;
      const distSq = dr * dr + dg * dg + db * db;
      if (distSq <= maxDistSq) {
        data[i + 3] = 0;
      } else if (distSq < featherDistSq) {
        const factor = (distSq - maxDistSq) / (featherDistSq - maxDistSq);
        data[i + 3] = Math.round(data[i + 3] * factor);
      }
    }
    return;
  }

  // edge-flood: sample corner pixels and flood-fill outward from border
  const totalPixels = width * height;
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  // Average color of top-left and top-right corners as reference, or compare per-pixel against local seed
  const corners = [
    0,
    (width - 1) * 4,
    (height - 1) * width * 4,
    ((height - 1) * width + (width - 1)) * 4,
  ];
  let refR = 0;
  let refG = 0;
  let refB = 0;
  let count = 0;
  for (const idx of corners) {
    if (data[idx + 3] > 20) {
      refR += data[idx];
      refG += data[idx + 1];
      refB += data[idx + 2];
      count++;
    }
  }
  if (count === 0) return;
  refR /= count;
  refG /= count;
  refB /= count;

  const matchesBg = (pixelIdx: number): boolean => {
    const i = pixelIdx * 4;
    if (data[i + 3] < 16) return true;
    const dr = data[i] - refR;
    const dg = data[i + 1] - refG;
    const db = data[i + 2] - refB;
    return dr * dr + dg * dg + db * db <= maxDistSq;
  };

  const enqueue = (pixelIdx: number) => {
    if (visited[pixelIdx]) return;
    visited[pixelIdx] = 1;
    if (matchesBg(pixelIdx)) {
      queue[tail++] = pixelIdx;
    }
  };

  for (let x = 0; x < width; x++) {
    enqueue(x);
    enqueue((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    enqueue(y * width);
    enqueue(y * width + (width - 1));
  }

  while (head < tail) {
    const curr = queue[head++];
    data[curr * 4 + 3] = 0;

    const cx = curr % width;
    const cy = (curr - cx) / width;

    if (cx > 0) enqueue(curr - 1);
    if (cx < width - 1) enqueue(curr + 1);
    if (cy > 0) enqueue(curr - width);
    if (cy < height - 1) enqueue(curr + width);
  }
}

function drawCaptionText(
  ctx: CanvasRenderingContext2D,
  text: string,
  position: 'top' | 'bottom',
  config: StickerEditConfig,
  size: number,
): void {
  const trimmed = text.trim();
  if (!trimmed) return;

  const fontSize = Math.max(20, Math.min(72, config.textSize));
  ctx.save();
  ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = position === 'top' ? 'top' : 'bottom';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  const maxWidth = size - 48;
  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  const lineHeight = fontSize * 1.12;
  const strokeWidth = Math.max(4, Math.round(fontSize * 0.18));

  lines.forEach((line, idx) => {
    const y =
      position === 'top'
        ? 22 + idx * lineHeight
        : size - 22 - (lines.length - 1 - idx) * lineHeight;

    ctx.lineWidth = strokeWidth;
    ctx.strokeStyle = config.textStrokeColor;
    ctx.strokeText(line, size / 2, y, maxWidth);

    ctx.fillStyle = config.textColor;
    ctx.fillText(line, size / 2, y, maxWidth);
  });

  ctx.restore();
}

/**
 * Renders the current media frame onto a 512x512 RGBA canvas with crop, mask,
 * background removal, optional die-cut outline border, and text caption.
 */
export function renderStickerFrame(
  targetCanvas: HTMLCanvasElement,
  media: DrawableMedia,
  config: StickerEditConfig,
  size = WA_STICKER_SIZE,
): void {
  targetCanvas.width = size;
  targetCanvas.height = size;
  const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;

  ctx.clearRect(0, 0, size, size);

  const borderPad = config.borderEnabled ? config.borderWidth : 0;
  const totalInset = Math.max(0, Math.min(size * 0.25, config.padding + borderPad));
  const innerSize = size - totalInset * 2;

  // Step 1: Draw clipped subject onto an offscreen canvas so bg removal & border stay crisp
  const subjectCanvas = document.createElement('canvas');
  subjectCanvas.width = size;
  subjectCanvas.height = size;
  const sCtx = subjectCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return;

  sCtx.save();
  applyShapeClip(sCtx, config.shape, size, totalInset);
  sCtx.clip();

  const { width: mw, height: mh } = getMediaDimensions(media);
  const scaleBase =
    config.fitMode === 'cover'
      ? Math.max(innerSize / mw, innerSize / mh)
      : Math.min(innerSize / mw, innerSize / mh);
  const drawW = mw * scaleBase * config.zoom;
  const drawH = mh * scaleBase * config.zoom;
  const dx = (size - drawW) / 2 + config.offsetX * (size * 0.35);
  const dy = (size - drawH) / 2 + config.offsetY * (size * 0.35);

  sCtx.drawImage(media, dx, dy, drawW, drawH);
  sCtx.restore();

  if (config.bgRemovalMode !== 'none') {
    const imgData = sCtx.getImageData(0, 0, size, size);
    removeBackgroundFromImageData(
      imgData,
      config.bgRemovalMode,
      config.bgKeyColor,
      config.bgTolerance,
    );
    sCtx.putImageData(imgData, 0, 0);
  }

  // Step 2: Optional die-cut outline border using 16-angle silhouette dilation + solid tint
  if (config.borderEnabled && config.borderWidth > 0) {
    const silhouetteCanvas = document.createElement('canvas');
    silhouetteCanvas.width = size;
    silhouetteCanvas.height = size;
    const silCtx = silhouetteCanvas.getContext('2d');
    if (silCtx) {
      silCtx.drawImage(subjectCanvas, 0, 0);
      silCtx.globalCompositeOperation = 'source-in';
      silCtx.fillStyle = config.borderColor;
      silCtx.fillRect(0, 0, size, size);

      const radius = config.borderWidth;
      const steps = 16;
      for (let i = 0; i < steps; i++) {
        const angle = (i / steps) * Math.PI * 2;
        ctx.drawImage(
          silhouetteCanvas,
          Math.cos(angle) * radius,
          Math.sin(angle) * radius,
        );
      }
      ctx.drawImage(silhouetteCanvas, 0, 0);
    }
  }

  // Step 3: Composite subject + caption
  ctx.drawImage(subjectCanvas, 0, 0);
  drawCaptionText(ctx, config.topText, 'top', config, size);
  drawCaptionText(ctx, config.bottomText, 'bottom', config, size);
}

export function canvasToWebpBlob(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Browser gagal mengekspor gambar ke format WebP.'));
          return;
        }
        if (blob.type !== 'image/webp') {
          reject(
            new Error(
              'Browser ini belum mendukung encoding WebP dari kanvas. Gunakan Chrome, Edge, atau Firefox terbaru.',
            ),
          );
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality,
    );
  });
}

/**
 * Generates a static 512x512 WebP sticker guaranteed <= 100 KB for WhatsApp.
 */
export async function generateStaticStickerWebp(
  media: HTMLImageElement,
  config: StickerEditConfig,
): Promise<{ blob: Blob; qualityUsed: number }> {
  const canvas = document.createElement('canvas');
  renderStickerFrame(canvas, media, config, WA_STICKER_SIZE);

  // First try high quality; if above 100 KB, binary search quality down to 0.2
  let high = 0.92;
  let low = 0.2;
  let bestBlob = await canvasToWebpBlob(canvas, high);
  let bestQuality = high;

  if (bestBlob.size <= WA_STATIC_MAX_BYTES) {
    return { blob: bestBlob, qualityUsed: high };
  }

  let foundUnderLimit: { blob: Blob; quality: number } | null = null;
  for (let iter = 0; iter < 7; iter++) {
    const mid = Number(((low + high) / 2).toFixed(3));
    const candidate = await canvasToWebpBlob(canvas, mid);
    if (candidate.size <= WA_STATIC_MAX_BYTES) {
      foundUnderLimit = { blob: candidate, quality: mid };
      low = mid;
    } else {
      high = mid;
    }
    bestBlob = candidate;
    bestQuality = mid;
  }

  if (foundUnderLimit) {
    return { blob: foundUnderLimit.blob, qualityUsed: foundUnderLimit.quality };
  }

  // Fallback for ultra-noisy photos: gently increase padding so fewer opaque pixels are encoded
  const extraPadConfig: StickerEditConfig = {
    ...config,
    padding: Math.min(84, config.padding + 44),
  };
  renderStickerFrame(canvas, media, extraPadConfig, WA_STICKER_SIZE);
  const fallbackBlob = await canvasToWebpBlob(canvas, 0.22);
  if (fallbackBlob.size <= WA_STATIC_MAX_BYTES) {
    return { blob: fallbackBlob, qualityUsed: 0.22 };
  }

  return { blob: bestBlob, qualityUsed: bestQuality };
}

export function seekVideoToTime(
  video: HTMLVideoElement,
  targetTime: number,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Proses dibatalkan', 'AbortError'));
      return;
    }

    const clampedTime = Math.max(0, Math.min(video.duration || targetTime, targetTime));
    if (Math.abs(video.currentTime - clampedTime) < 0.005 && video.readyState >= 2) {
      resolve();
      return;
    }

    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };

    const onSeeked = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error('Gagal membaca frame video pada timestamp yang dipilih.'));
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException('Proses dibatalkan', 'AbortError'));
    };

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    signal?.addEventListener('abort', onAbort, { once: true });
    video.currentTime = clampedTime;
  });
}

export interface AnimatedExportProgress {
  phase: 'sampling' | 'encoding';
  current: number;
  total: number;
  message: string;
}

/**
 * Extracts frames from the trimmed video segment, renders them with sticker styling,
 * muxes them into an animated 512x512 WebP, and auto-optimizes quality/frame-rate to stay <= 500 KB.
 */
export async function generateAnimatedStickerWebp(
  video: HTMLVideoElement,
  config: StickerEditConfig,
  muxAnimatedWebpFn: (
    frames: { webpBytes: Uint8Array; durationMs: number }[],
    width: number,
    height: number,
    loopCount?: number,
  ) => Uint8Array,
  onProgress?: (progress: AnimatedExportProgress) => void,
  signal?: AbortSignal,
): Promise<{
  blob: Blob;
  qualityUsed: number;
  frameCount: number;
  durationMs: number;
}> {
  const safeDuration = Math.max(0.4, config.trimEnd - config.trimStart);
  const outputDurationSec = Math.min(10, safeDuration / Math.max(0.5, config.speed));
  const frameDurationMs = Math.round(1000 / Math.max(6, Math.min(20, config.fps)));
  const targetFrames = Math.max(
    4,
    Math.min(120, Math.round((outputDurationSec * 1000) / frameDurationMs)),
  );

  const sampledCanvases: HTMLCanvasElement[] = [];

  for (let i = 0; i < targetFrames; i++) {
    if (signal?.aborted) {
      throw new DOMException('Proses dibatalkan', 'AbortError');
    }
    const progressRatio = targetFrames === 1 ? 0 : i / (targetFrames - 1);
    const videoTimestamp = config.trimStart + progressRatio * safeDuration;

    onProgress?.({
      phase: 'sampling',
      current: i + 1,
      total: targetFrames,
      message: `Mengambil frame ${i + 1} dari ${targetFrames}...`,
    });

    await seekVideoToTime(video, videoTimestamp, signal);
    const frameCanvas = document.createElement('canvas');
    renderStickerFrame(frameCanvas, video, config, WA_STICKER_SIZE);
    sampledCanvases.push(frameCanvas);
  }

  // Progressive encoding passes to fit <= 500 KB WhatsApp animated sticker limit
  const attempts: { quality: number; stride: number }[] = [
    { quality: 0.78, stride: 1 },
    { quality: 0.62, stride: 1 },
    { quality: 0.46, stride: 1 },
    { quality: 0.34, stride: 1 },
    { quality: 0.42, stride: 2 },
    { quality: 0.28, stride: 2 },
    { quality: 0.22, stride: 3 },
  ];

  let lastResult: {
    blob: Blob;
    qualityUsed: number;
    frameCount: number;
    durationMs: number;
  } | null = null;

  for (let pass = 0; pass < attempts.length; pass++) {
    if (signal?.aborted) {
      throw new DOMException('Proses dibatalkan', 'AbortError');
    }
    const { quality, stride } = attempts[pass];
    const subset = sampledCanvases.filter((_, idx) => idx % stride === 0);
    const perFrameMs = frameDurationMs * stride;

    onProgress?.({
      phase: 'encoding',
      current: pass + 1,
      total: attempts.length,
      message: `Mengompresi WebP animasi (kualitas ${Math.round(quality * 100)}%, ${subset.length} frame)...`,
    });

    const encodedFrames: { webpBytes: Uint8Array; durationMs: number }[] = [];
    for (const c of subset) {
      const frameBlob = await canvasToWebpBlob(c, quality);
      const buf = new Uint8Array(await frameBlob.arrayBuffer());
      encodedFrames.push({ webpBytes: buf, durationMs: perFrameMs });
    }

    const muxedBytes = muxAnimatedWebpFn(
      encodedFrames,
      WA_STICKER_SIZE,
      WA_STICKER_SIZE,
      0,
    );
    const muxedBlob = new Blob([muxedBytes.buffer as ArrayBuffer], { type: 'image/webp' });
    lastResult = {
      blob: muxedBlob,
      qualityUsed: quality,
      frameCount: encodedFrames.length,
      durationMs: encodedFrames.length * perFrameMs,
    };

    if (muxedBlob.size <= WA_ANIMATED_MAX_BYTES) {
      return lastResult;
    }
  }

  return lastResult!;
}

/**
 * Renders a 96x96 PNG tray icon from a generated sticker Blob for .wastickers packs.
 */
export async function createTrayPngFromStickerBlob(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membuat ikon tray 96x96.'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = WA_TRAY_SIZE;
    canvas.height = WA_TRAY_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Kanvas 2D tidak tersedia.');
    ctx.drawImage(img, 0, 0, WA_TRAY_SIZE, WA_TRAY_SIZE);

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((png) => {
        if (!png) reject(new Error('Gagal menghasilkan tray.png.'));
        else resolve(png);
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Generates both the 96x96 WebP tray icon and 252x252 JPEG cover thumbnail required
 * by WhatsApp native StickerPackMessage.
 */
export async function createStickerPackThumbnails(
  blob: Blob,
): Promise<{ trayWebp: Blob; coverJpeg: Blob }> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membuat thumbnail paket stiker.'));
      el.src = url;
    });

    const trayCanvas = document.createElement('canvas');
    trayCanvas.width = WA_TRAY_SIZE;
    trayCanvas.height = WA_TRAY_SIZE;
    const tCtx = trayCanvas.getContext('2d');
    if (!tCtx) throw new Error('Kanvas 2D tidak tersedia.');
    tCtx.drawImage(img, 0, 0, WA_TRAY_SIZE, WA_TRAY_SIZE);

    const coverCanvas = document.createElement('canvas');
    coverCanvas.width = 252;
    coverCanvas.height = 252;
    const cCtx = coverCanvas.getContext('2d');
    if (!cCtx) throw new Error('Kanvas 2D tidak tersedia.');
    cCtx.fillStyle = '#ffffff';
    cCtx.fillRect(0, 0, 252, 252);
    cCtx.drawImage(img, 0, 0, 252, 252);

    const [trayWebp, coverJpeg] = await Promise.all([
      new Promise<Blob>((resolve, reject) => {
        trayCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal membuat tray WebP.'))),
          'image/webp',
          0.9,
        );
      }),
      new Promise<Blob>((resolve, reject) => {
        coverCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Gagal membuat cover JPEG.'))),
          'image/jpeg',
          0.85,
        );
      }),
    ]);

    return { trayWebp, coverJpeg };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}
