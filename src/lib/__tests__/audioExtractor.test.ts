import { describe, expect, it } from 'vitest';
import { encodeMonoWav } from '../audioExtractor';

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
});
