/**
 * Encodes mono Float32 PCM samples (-1..1) into a standard 16-bit PCM WAV buffer.
 */
export function encodeMonoWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

export interface ExtractedAudioResult {
  blob: Blob;
  durationMs: number;
  hasAudio: boolean;
}

function hasNonSilentPeak(samples: Float32Array): boolean {
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]) >= 0.0005) return true;
  }
  return false;
}

async function renderAudioBufferToWav(
  decoded: AudioBuffer,
  startSec: number,
  endSec: number,
  speed: number,
): Promise<ExtractedAudioResult | null> {
  const safeStart = Math.max(0, Math.min(decoded.duration, startSec));
  const safeEnd = Math.max(safeStart + 0.1, Math.min(decoded.duration, endSec));
  const clipDuration = Math.min(10, safeEnd - safeStart);
  const safeSpeed = Math.max(0.5, Math.min(2, speed));
  const targetDuration = Math.max(0.2, Math.min(10, clipDuration / safeSpeed));
  const targetSampleRate = 24000;
  const targetLength = Math.max(1, Math.round(targetDuration * targetSampleRate));

  const offline = new OfflineAudioContext(1, targetLength, targetSampleRate);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.playbackRate.value = safeSpeed;
  source.connect(offline.destination);
  source.start(0, safeStart, clipDuration);

  const rendered = await offline.startRendering();
  const channelData = rendered.getChannelData(0);

  if (!hasNonSilentPeak(channelData)) {
    return null;
  }

  const wavBytes = encodeMonoWav(channelData, targetSampleRate);
  const blob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  return {
    blob,
    durationMs: Math.round(targetDuration * 1000),
    hasAudio: true,
  };
}

/**
 * Fallback extractor for MP4/MOV video containers whose audio track cannot be decoded
 * directly by AudioContext.decodeAudioData in some browsers. Plays a hidden <video>
 * routed silently through Web Audio MediaStreamDestination and records the audio stream.
 */
async function extractAudioViaVideoElement(
  mediaFile: File | Blob,
  startSec: number,
  endSec: number,
  speed: number,
  ctx: AudioContext,
  signal?: AbortSignal,
): Promise<ExtractedAudioResult | null> {
  if (typeof MediaRecorder === 'undefined' || typeof ctx.createMediaStreamDestination !== 'function') {
    return null;
  }

  const audioMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : '';

  if (!audioMime) return null;

  const url = URL.createObjectURL(mediaFile);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.muted = false;
  video.volume = 1;
  video.preload = 'auto';

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Gagal memuat trek audio video.'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : endSec;
    const safeStart = Math.max(0, Math.min(duration, startSec));
    const safeEnd = Math.max(safeStart + 0.2, Math.min(duration, endSec));
    const safeSpeed = Math.max(0.5, Math.min(2, speed));
    const waitMs = Math.min(10500, Math.max(400, Math.round(((safeEnd - safeStart) / safeSpeed) * 1000)));

    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }

    const sourceNode = ctx.createMediaElementSource(video);
    const dest = ctx.createMediaStreamDestination();
    // Connect only to MediaStreamDestination (not speakers) so capture is silent
    sourceNode.connect(dest);

    const recorder = new MediaRecorder(dest.stream, { mimeType: audioMime });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) chunks.push(ev.data);
    };

    const stopped = new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: audioMime }));
    });

    video.playbackRate = safeSpeed;
    video.currentTime = safeStart;
    await new Promise<void>((resolve) => {
      video.addEventListener('seeked', () => resolve(), { once: true });
      setTimeout(resolve, 250);
    });

    recorder.start(100);
    await video.play();

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, waitMs);

      const onAbort = () => {
        window.clearTimeout(timer);
        reject(new DOMException('Ekstraksi audio dibatalkan', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });

    video.pause();
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    const recordedBlob = await stopped;
    sourceNode.disconnect();

    if (recordedBlob.size === 0) return null;

    const decoded = await ctx.decodeAudioData((await recordedBlob.arrayBuffer()).slice(0));
    return await renderAudioBufferToWav(decoded, 0, decoded.duration, 1);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    return null;
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

/**
 * Decodes the audio track of an MP4/WebM/audio file in the browser, slices [startSec, endSec],
 * applies playback speed, resamples to 24 kHz mono, and returns a compact WAV Blob.
 * Falls back to MediaElement capture for MP4 files that decodeAudioData cannot parse directly.
 */
export async function extractAudioClipFromMedia(
  mediaFile: File | Blob,
  startSec: number,
  endSec: number,
  speed = 1,
  signal?: AbortSignal,
): Promise<ExtractedAudioResult | null> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

  if (!AudioCtx) {
    throw new Error('Browser tidak mendukung Web Audio API untuk ekstraksi suara.');
  }

  const ctx = new AudioCtx();
  try {
    const rawBuffer = await mediaFile.arrayBuffer();
    try {
      const decoded = await ctx.decodeAudioData(rawBuffer.slice(0));
      return await renderAudioBufferToWav(decoded, startSec, endSec, speed);
    } catch {
      // Fallback for MP4/MOV video containers
      if (mediaFile.type.startsWith('video/') || !mediaFile.type.startsWith('audio/')) {
        return await extractAudioViaVideoElement(
          mediaFile,
          startSec,
          endSec,
          speed,
          ctx,
          signal,
        );
      }
      return null;
    }
  } finally {
    await ctx.close().catch(() => {});
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result;
      if (typeof result !== 'string') {
        reject(new Error('Gagal membaca data biner file.'));
        return;
      }
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal mengonversi file ke base64.'));
    reader.readAsDataURL(blob);
  });
}
