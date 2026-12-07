export interface AnimatedWebpFrame {
  webpBytes: Uint8Array;
  durationMs: number;
}

const FOURCC_RIFF = [0x52, 0x49, 0x46, 0x46]; // 'RIFF'
const FOURCC_WEBP = [0x57, 0x45, 0x42, 0x50]; // 'WEBP'
const FOURCC_VP8X = [0x56, 0x50, 0x38, 0x58]; // 'VP8X'
const FOURCC_ANIM = [0x41, 0x4e, 0x49, 0x4d]; // 'ANIM'
const FOURCC_ANMF = [0x41, 0x4e, 0x4d, 0x46]; // 'ANMF'

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3],
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function writeUint32LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
  out[offset + 3] = (value >>> 24) & 0xff;
}

function writeUint24LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
  out[offset + 2] = (value >>> 16) & 0xff;
}

function writeUint16LE(out: Uint8Array, offset: number, value: number): void {
  out[offset] = value & 0xff;
  out[offset + 1] = (value >>> 8) & 0xff;
}

export interface ExtractedWebpFramePayload {
  chunks: Uint8Array[];
  totalByteLength: number;
  hasAlpha: boolean;
}

/**
 * Extracts ALPH, VP8, and VP8L chunks from a single-frame RIFF WebP buffer.
 * Metadata chunks (VP8X, ICCP, EXIF, XMP) are stripped so the frame can be embedded inside ANMF.
 */
export function extractWebpFrameChunks(webpBytes: Uint8Array): ExtractedWebpFramePayload {
  if (
    webpBytes.length < 12 ||
    readFourCC(webpBytes, 0) !== 'RIFF' ||
    readFourCC(webpBytes, 8) !== 'WEBP'
  ) {
    throw new Error('Data frame bukan format RIFF WEBP yang valid.');
  }

  const chunks: Uint8Array[] = [];
  let totalByteLength = 0;
  let hasAlpha = false;
  let offset = 12;

  while (offset + 8 <= webpBytes.length) {
    const fourcc = readFourCC(webpBytes, offset);
    const chunkSize = readUint32LE(webpBytes, offset + 4);
    const paddedSize = chunkSize + (chunkSize & 1);
    const chunkEnd = offset + 8 + paddedSize;

    if (offset + 8 + chunkSize > webpBytes.length) {
      throw new Error(`Chunk WebP "${fourcc}" terpotong.`);
    }

    if (fourcc === 'ALPH' || fourcc === 'VP8 ' || fourcc === 'VP8L') {
      if (fourcc === 'ALPH' || fourcc === 'VP8L') {
        hasAlpha = true;
      }
      const sliceEnd = Math.min(chunkEnd, webpBytes.length);
      const rawChunk = webpBytes.slice(offset, sliceEnd);
      // Ensure even-byte RIFF padding if the source omitted trailing pad byte on final chunk.
      if ((rawChunk.length & 1) === 1) {
        const padded = new Uint8Array(rawChunk.length + 1);
        padded.set(rawChunk);
        chunks.push(padded);
        totalByteLength += padded.length;
      } else {
        chunks.push(rawChunk);
        totalByteLength += rawChunk.length;
      }
    }

    offset = chunkEnd;
  }

  if (chunks.length === 0) {
    throw new Error('Frame WebP tidak memiliki payload VP8/VP8L.');
  }

  return { chunks, totalByteLength, hasAlpha };
}

/**
 * Muxes single-frame WebP byte buffers into an animated RIFF WebP container
 * compliant with WhatsApp animated sticker requirements (VP8X + ANIM + ANMF).
 */
export function muxAnimatedWebp(
  frames: AnimatedWebpFrame[],
  width: number,
  height: number,
  loopCount = 0,
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('Minimal dibutuhkan 1 frame untuk membuat stiker animasi.');
  }
  if (width < 1 || height < 1 || width > 16384 || height > 16384) {
    throw new Error('Dimensi kanvas WebP tidak valid.');
  }

  const extractedFrames = frames.map((frame) => ({
    payload: extractWebpFrameChunks(frame.webpBytes),
    durationMs: Math.max(10, Math.min(0xffffff, Math.round(frame.durationMs))),
  }));

  const anyAlpha = extractedFrames.some((f) => f.payload.hasAlpha);

  // VP8X chunk: 8-byte header + 10-byte body = 18 bytes
  const vp8xChunk = new Uint8Array(18);
  vp8xChunk.set(FOURCC_VP8X, 0);
  writeUint32LE(vp8xChunk, 4, 10);
  // Byte 8 flags: bit 1 (0x02) = Animation, bit 4 (0x10) = Alpha
  vp8xChunk[8] = 0x02 | (anyAlpha ? 0x10 : 0x00);
  writeUint24LE(vp8xChunk, 12, width - 1);
  writeUint24LE(vp8xChunk, 15, height - 1);

  // ANIM chunk: 8-byte header + 6-byte body = 14 bytes
  const animChunk = new Uint8Array(14);
  animChunk.set(FOURCC_ANIM, 0);
  writeUint32LE(animChunk, 4, 6);
  // Background color BGRA = transparent (0, 0, 0, 0)
  writeUint32LE(animChunk, 8, 0);
  writeUint16LE(animChunk, 12, loopCount);

  // Build ANMF chunks
  const anmfChunks: Uint8Array[] = [];
  let anmfTotalSize = 0;

  for (const frame of extractedFrames) {
    const anmfPayloadSize = 16 + frame.payload.totalByteLength;
    const paddedAnmfPayloadSize = anmfPayloadSize + (anmfPayloadSize & 1);
    const chunk = new Uint8Array(8 + paddedAnmfPayloadSize);

    chunk.set(FOURCC_ANMF, 0);
    writeUint32LE(chunk, 4, anmfPayloadSize);
    // Frame X = 0, Frame Y = 0
    writeUint24LE(chunk, 8, 0);
    writeUint24LE(chunk, 11, 0);
    // Frame Width - 1, Height - 1
    writeUint24LE(chunk, 14, width - 1);
    writeUint24LE(chunk, 17, height - 1);
    // Frame Duration in ms
    writeUint24LE(chunk, 20, frame.durationMs);
    // Flags: 0x02 (Do not blend) | 0x01 (Dispose to background) = 0x03
    chunk[23] = 0x03;

    let writeOffset = 24;
    for (const subChunk of frame.payload.chunks) {
      chunk.set(subChunk, writeOffset);
      writeOffset += subChunk.length;
    }

    anmfChunks.push(chunk);
    anmfTotalSize += chunk.length;
  }

  const riffPayloadSize = 4 + vp8xChunk.length + animChunk.length + anmfTotalSize;
  const output = new Uint8Array(8 + riffPayloadSize);

  output.set(FOURCC_RIFF, 0);
  writeUint32LE(output, 4, riffPayloadSize);
  output.set(FOURCC_WEBP, 8);

  let pos = 12;
  output.set(vp8xChunk, pos);
  pos += vp8xChunk.length;
  output.set(animChunk, pos);
  pos += animChunk.length;

  for (const anmf of anmfChunks) {
    output.set(anmf, pos);
    pos += anmf.length;
  }

  return output;
}
