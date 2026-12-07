import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { buildWastickersArchive } from '../wastickersPacker';
import * as canvasRenderer from '../canvasRenderer';
import { GeneratedSticker, WA_STATIC_MAX_BYTES } from '../../types/sticker';

describe('wastickersPacker', () => {
  it('builds a valid .wastickers ZIP with title, author, tray.png, and numbered .webp files', async () => {
    vi.spyOn(canvasRenderer, 'createTrayPngFromStickerBlob').mockResolvedValue(
      new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }),
    );

    const dummyStickers: GeneratedSticker[] = [1, 2, 3].map((n) => ({
      id: `id-${n}`,
      kind: 'image',
      name: `sticker-${n}.webp`,
      blob: new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], { type: 'image/webp' }),
      previewUrl: `blob:mock-${n}`,
      sizeBytes: 12000,
      maxBytes: WA_STATIC_MAX_BYTES,
      mimeType: 'image/webp',
      fileExtension: 'webp',
      width: 512,
      height: 512,
      qualityUsed: 0.92,
      createdAt: Date.now(),
    }));

    const { blob, filename } = await buildWastickersArchive(dummyStickers, {
      title: 'Koleksi Meme Indo',
      author: 'Budi',
    });

    expect(filename).toBe('koleksi-meme-indo.wastickers');
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    expect(await zip.file('title.txt')?.async('string')).toBe('Koleksi Meme Indo');
    expect(await zip.file('author.txt')?.async('string')).toBe('Budi');
    expect(zip.file('tray.png')).not.toBeNull();
    expect(zip.file('01.webp')).not.toBeNull();
    expect(zip.file('02.webp')).not.toBeNull();
    expect(zip.file('03.webp')).not.toBeNull();
  });

  it('rejects empty sticker list', async () => {
    await expect(
      buildWastickersArchive([], { title: 'Kosong', author: 'Test' }),
    ).rejects.toThrow();
  });
});
