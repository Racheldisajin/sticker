import JSZip from 'jszip';
import { GeneratedSticker, StickerPackMeta } from '../types/sticker';
import { createTrayPngFromStickerBlob } from './canvasRenderer';

/**
 * Bundles stickers into a .wastickers ZIP archive compatible with WhatsApp
 * sticker importer apps on Android & iOS (Sticker Maker, Personal Stickers).
 */
export async function buildWastickersArchive(
  stickers: GeneratedSticker[],
  meta: StickerPackMeta,
): Promise<{ blob: Blob; filename: string }> {
  if (stickers.length === 0) {
    throw new Error('Tambahkan minimal 1 stiker ke paket sebelum mengekspor.');
  }

  const zip = new JSZip();
  const safeTitle = (meta.title.trim() || 'Paket Stiker WA').slice(0, 64);
  const safeAuthor = (meta.author.trim() || 'StikerWA').slice(0, 64);

  zip.file('title.txt', safeTitle);
  zip.file('author.txt', safeAuthor);

  const trayPng = await createTrayPngFromStickerBlob(stickers[0].blob);
  zip.file('tray.png', trayPng);

  stickers.slice(0, 30).forEach((sticker, idx) => {
    const fileIndex = String(idx + 1).padStart(2, '0');
    zip.file(`${fileIndex}.webp`, sticker.blob);
  });

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const slug = safeTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  return {
    blob,
    filename: `${slug || 'paket-stiker-wa'}.wastickers`,
  };
}
