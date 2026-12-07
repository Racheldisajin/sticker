import { describe, expect, it } from 'vitest';
import { extractWebpFrameChunks, muxAnimatedWebp } from '../webpMuxer';

function makeMinimalSingleFrameWebp(withAlpha: boolean): Uint8Array {
  // Construct a minimal valid RIFF WEBP buffer with VP8 (and optional ALPH) chunk
  const chunks: Uint8Array[] = [];

  if (withAlpha) {
    const alph = new Uint8Array(12); // 'ALPH' + size(4) + 4 bytes
    alph.set([0x41, 0x4c, 0x50, 0x48], 0);
    alph[4] = 4;
    alph.set([0x00, 0xaa, 0xbb, 0xcc], 8);
    chunks.push(alph);
  }

  const vp8 = new Uint8Array(14); // 'VP8 ' + size(5) + 5 bytes + 1 pad byte = 14
  vp8.set([0x56, 0x50, 0x38, 0x20], 0);
  vp8[4] = 5;
  vp8.set([0x9d, 0x01, 0x2a, 0x01, 0x02], 8);
  chunks.push(vp8);

  const bodyLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const totalSize = 12 + bodyLen;
  const out = new Uint8Array(totalSize);
  out.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  const riffSize = totalSize - 8;
  out[4] = riffSize & 0xff;
  out[5] = (riffSize >>> 8) & 0xff;
  out[6] = (riffSize >>> 16) & 0xff;
  out[7] = (riffSize >>> 24) & 0xff;
  out.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP

  let pos = 12;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

describe('webpMuxer', () => {
  it('extracts VP8 and ALPH chunks cleanly', () => {
    const frame = makeMinimalSingleFrameWebp(true);
    const extracted = extractWebpFrameChunks(frame);
    expect(extracted.hasAlpha).toBe(true);
    expect(extracted.chunks).toHaveLength(2);
  });

  it('muxes multiple frames into a valid RIFF WEBP VP8X + ANIM + ANMF container', () => {
    const f1 = makeMinimalSingleFrameWebp(true);
    const f2 = makeMinimalSingleFrameWebp(false);

    const animated = muxAnimatedWebp(
      [
        { webpBytes: f1, durationMs: 100 },
        { webpBytes: f2, durationMs: 120 },
      ],
      512,
      512,
      0,
    );

    const header = String.fromCharCode(...animated.slice(0, 4));
    const webp = String.fromCharCode(...animated.slice(8, 12));
    const vp8x = String.fromCharCode(...animated.slice(12, 16));
    const anim = String.fromCharCode(...animated.slice(30, 34));
    const anmf1 = String.fromCharCode(...animated.slice(44, 48));

    expect(header).toBe('RIFF');
    expect(webp).toBe('WEBP');
    expect(vp8x).toBe('VP8X');
    // VP8X flags byte: 0x02 (animation) | 0x10 (alpha) = 0x12
    expect(animated[20]).toBe(0x12);
    expect(anim).toBe('ANIM');
    expect(anmf1).toBe('ANMF');
    // RIFF size field matches total length - 8
    const riffSize =
      (animated[4] |
        (animated[5] << 8) |
        (animated[6] << 16) |
        (animated[7] << 24)) >>>
      0;
    expect(riffSize).toBe(animated.length - 8);
  });

  it('rejects empty frame list', () => {
    expect(() => muxAnimatedWebp([], 512, 512)).toThrow();
  });
});
