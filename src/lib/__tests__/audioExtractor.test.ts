import { describe, expect, it } from 'vitest';
import { blobToBase64, encodeMonoWav } from '../audioExtractor';

describe('audioExtractor', () => {
  it('encodes mono PCM samples into a valid RIFF WAVE header', () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const wav = encodeMonoWav(samples, 24000);

    expect(wav.length).toBe(44 + samples.length * 2);
    expect(String.fromCharCode(...wav.slice(0, 4))).toBe('RIFF');
    expect(String.fromCharCode(...wav.slice(8, 12))).toBe('WAVE');
    expect(String.fromCharCode(...wav.slice(12, 16))).toBe('fmt ');
    expect(String.fromCharCode(...wav.slice(36, 40))).toBe('data');

    const view = new DataView(wav.buffer);
    expect(view.getUint32(24, true)).toBe(24000); // sampleRate
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint16(34, true)).toBe(16); // 16-bit
  });

  it('converts Blob with comma-containing codecs MIME cleanly to exact base64', async () => {
    const ebmlBytes = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
    const blob = new Blob([ebmlBytes], { type: 'video/webm;codecs=vp8,opus' });
    const b64 = await blobToBase64(blob);
    const decoded = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    expect(Array.from(decoded)).toEqual(Array.from(ebmlBytes));
  });
});
