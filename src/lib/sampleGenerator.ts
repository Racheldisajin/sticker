/**
 * Generates clean sample photo and animated video files locally via Canvas
 * so users can test sticker generation immediately without external downloads.
 */
export async function createSamplePhotoFile(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 640;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Kanvas tidak tersedia.');

  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(0, 0, 640, 640);

  // Geometric stamp badge
  ctx.fillStyle = '#0f766e';
  ctx.beginPath();
  ctx.arc(320, 300, 190, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '700 84px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('HALO!', 320, 290);

  ctx.fillStyle = '#0f172a';
  ctx.font = '700 40px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText('CONTOH STIKER', 320, 545);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) reject(new Error('Gagal membuat gambar contoh.'));
      else resolve(b);
    }, 'image/png');
  });

  return new File([blob], 'contoh-stiker.png', { type: 'image/png' });
}

export async function createSampleVideoFile(): Promise<File> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Browser ini tidak mendukung pembuatan video contoh otomatis. Silakan unggah file MP4 Anda sendiri.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 480;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof canvas.captureStream !== 'function') {
    throw new Error('Capture stream kanvas tidak didukung di browser ini. Silakan unggah file MP4 langsung.');
  }

  const stream = canvas.captureStream(24);
  let audioCtx: AudioContext | null = null;
  let osc: OscillatorNode | null = null;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      if (typeof audioCtx.createMediaStreamDestination === 'function') {
        const dest = audioCtx.createMediaStreamDestination();
        osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, audioCtx.currentTime);
        osc.frequency.setValueAtTime(659.25, audioCtx.currentTime + 0.45);
        osc.frequency.setValueAtTime(783.99, audioCtx.currentTime + 0.9);
        gain.gain.setValueAtTime(0.18, audioCtx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 1.85);
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      }
    }
  } catch {
    // Fallback to video-only sample if Web Audio stream routing is unavailable
  }

  const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
    ? 'video/webm;codecs=vp8,opus'
    : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
      ? 'video/webm;codecs=vp8'
      : 'video/webm';

  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 900_000 });
  const chunks: BlobPart[] = [];

  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType }));
    };
  });

  recorder.start();

  const totalFrames = 48; // ~2 seconds at 24fps
  for (let i = 0; i < totalFrames; i++) {
    const t = i / totalFrames;
    const bounce = Math.sin(t * Math.PI * 2) * 28;
    const scale = 1 + Math.sin(t * Math.PI * 4) * 0.06;

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 480, 480);

    ctx.save();
    ctx.translate(240, 240 + bounce);
    ctx.scale(scale, scale);

    ctx.fillStyle = '#14b8a6';
    ctx.beginPath();
    ctx.roundRect(-140, -90, 280, 180, 36);
    ctx.fill();

    ctx.fillStyle = '#042f2e';
    ctx.font = '700 52px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GASKEUN', 0, 4);
    ctx.restore();

    await new Promise((r) => setTimeout(r, 40));
  }

  recorder.stop();
  osc?.stop();
  await audioCtx?.close().catch(() => {});
  const videoBlob = await stopped;
  return new File([videoBlob], 'contoh-animasi.webm', { type: 'video/webm' });
}
