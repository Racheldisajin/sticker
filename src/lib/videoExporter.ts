import { StickerEditConfig, WA_STICKER_SIZE } from '../types/sticker';
import { DrawableMedia, renderStickerFrame } from './canvasRenderer';

export interface SoundVideoExportResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  durationMs: number;
  thumbnailBase64: string;
}

function pickSupportedVideoMime(withAudio: boolean): { mimeType: string; extension: 'mp4' | 'webm' } {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser ini tidak mendukung MediaRecorder untuk ekspor video stiker.');
  }
  const candidates: { mimeType: string; extension: 'mp4' | 'webm' }[] = withAudio
    ? [
        { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
        { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
        { mimeType: 'video/webm', extension: 'webm' },
        { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
        { mimeType: 'video/mp4', extension: 'mp4' },
      ]
    : [
        { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
        { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
        { mimeType: 'video/webm', extension: 'webm' },
        { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
        { mimeType: 'video/mp4', extension: 'mp4' },
      ];

  for (const item of candidates) {
    if (MediaRecorder.isTypeSupported(item.mimeType)) {
      return item;
    }
  }
  throw new Error('Browser tidak mendukung format perekaman video MP4/WebM.');
}

/**
 * Renders a 512x512 MP4/WebM video sticker from the edited canvas, synced with the
 * extracted audio clip when available (so video stickers keep their sound in WhatsApp).
 */
export async function exportStickerVideo(
  media: DrawableMedia,
  config: StickerEditConfig,
  audioBlob: Blob | null,
  onProgress?: (elapsedSec: number, totalSec: number) => void,
  signal?: AbortSignal,
): Promise<SoundVideoExportResult> {
  const hasAudio = Boolean(audioBlob && audioBlob.size > 0);
  const { mimeType, extension } = pickSupportedVideoMime(hasAudio);

  const canvas = document.createElement('canvas');
  canvas.width = WA_STICKER_SIZE;
  canvas.height = WA_STICKER_SIZE;

  if (typeof canvas.captureStream !== 'function') {
    throw new Error('Browser ini belum mendukung captureStream kanvas.');
  }

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;

  try {
    const fps = Math.max(10, Math.min(24, config.fps || 15));
    const canvasStream = canvas.captureStream(fps);
    const tracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    const clipDur =
      media instanceof HTMLVideoElement
        ? Math.max(0.4, Math.min(10, (config.trimEnd - config.trimStart) / Math.max(0.5, config.speed)))
        : 4;
    let totalDurationSec = clipDur;

    if (hasAudio && audioBlob) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const audioBuffer = await audioCtx.decodeAudioData((await audioBlob.arrayBuffer()).slice(0));
        totalDurationSec = Math.max(0.4, Math.min(10, audioBuffer.duration));
        const dest = audioCtx.createMediaStreamDestination();
        audioSource = audioCtx.createBufferSource();
        audioSource.buffer = audioBuffer;
        audioSource.connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
      }
    }

    const combinedStream = new MediaStream(tracks);
    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: 1_200_000,
    });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const stopped = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder.onerror = () => reject(new Error('Gagal merekam video stiker.'));
    });

    if (media instanceof HTMLVideoElement) {
      media.muted = true;
      media.playbackRate = config.speed;
      media.currentTime = config.trimStart;
      await new Promise<void>((resolve) => {
        if (media.readyState >= 2) {
          media.addEventListener('seeked', () => resolve(), { once: true });
          setTimeout(resolve, 250);
        } else {
          resolve();
        }
      });
    }

    renderStickerFrame(canvas, media, config, WA_STICKER_SIZE);

    // Capture a compact 160x160 JPEG thumbnail for WhatsApp 1:1 preview metadata
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 160;
    thumbCanvas.height = 160;
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.fillStyle = '#000000';
      tCtx.fillRect(0, 0, 160, 160);
      tCtx.drawImage(canvas, 0, 0, 160, 160);
    }
    const thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
    const thumbnailBase64 = thumbDataUrl.includes(',') ? thumbDataUrl.split(',')[1] : '';

    recorder.start();
    audioSource?.start();
    if (media instanceof HTMLVideoElement) {
      await media.play().catch(() => {});
    }

    const startTime = performance.now();
    await new Promise<void>((resolve, reject) => {
      let rafId = 0;

      const finish = () => {
        cancelAnimationFrame(rafId);
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };

      const onAbort = () => {
        cancelAnimationFrame(rafId);
        try {
          if (recorder.state !== 'inactive') recorder.stop();
          audioSource?.stop();
          if (media instanceof HTMLVideoElement) media.pause();
        } catch {
          // ignore cleanup errors
        }
        reject(new DOMException('Ekspor video dibatalkan', 'AbortError'));
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      const loop = () => {
        const elapsedSec = (performance.now() - startTime) / 1000;
        onProgress?.(Math.min(totalDurationSec, elapsedSec), totalDurationSec);
        renderStickerFrame(canvas, media, config, WA_STICKER_SIZE);
        if (elapsedSec >= totalDurationSec) {
          finish();
          return;
        }
        rafId = requestAnimationFrame(loop);
      };

      rafId = requestAnimationFrame(loop);
    });

    if (media instanceof HTMLVideoElement) {
      media.pause();
    }
    try {
      audioSource?.stop();
    } catch {
      // already ended
    }
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }

    const finalBlob = await stopped;
    return {
      blob: finalBlob,
      mimeType,
      extension,
      durationMs: Math.round(totalDurationSec * 1000),
      thumbnailBase64,
    };
  } finally {
    await audioCtx?.close().catch(() => {});
  }
}
