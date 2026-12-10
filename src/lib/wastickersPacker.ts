import JSZip from 'jszip';
import { GeneratedSticker, StickerPackMeta } from '../types/sticker';
import { createTrayPngFromStickerBlob } from './canvasRenderer';

function normalizePackMeta(meta: StickerPackMeta): {
  safeTitle: string;
  safeAuthor: string;
  slug: string;
} {
  const safeTitle = (meta.title.trim() || 'Paket Stiker WA').slice(0, 64);
  const safeAuthor = (meta.author.trim() || 'StikerWA').slice(0, 64);
  const slug =
    safeTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'paket-stiker-wa';
  return { safeTitle, safeAuthor, slug };
}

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

  const webpStickers = stickers.filter((s) => s.fileExtension === 'webp').slice(0, 30);
  if (webpStickers.length === 0) {
    throw new Error('Ekspor .wastickers hanya mendukung stiker .webp (dari Gambar atau Link LINE).');
  }

  const zip = new JSZip();
  const { safeTitle, safeAuthor, slug } = normalizePackMeta(meta);

  zip.file('title.txt', safeTitle);
  zip.file('author.txt', safeAuthor);

  const trayPng = await createTrayPngFromStickerBlob(webpStickers[0].blob);
  zip.file('tray.png', trayPng);

  webpStickers.forEach((sticker, idx) => {
    const fileIndex = String(idx + 1).padStart(2, '0');
    zip.file(`${fileIndex}.webp`, sticker.blob);
  });

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${slug}.wastickers`,
  };
}

/**
 * Bundles all generated stickers (.webp) alongside their extracted audio tracks (.wav)
 * into a standard ZIP archive so sound stickers are preserved in local backups.
 */
export async function buildStickerAudioArchive(
  stickers: GeneratedSticker[],
  meta: StickerPackMeta,
): Promise<{ blob: Blob; filename: string; audioCount: number }> {
  if (stickers.length === 0) {
    throw new Error('Belum ada stiker yang digenerate untuk diunduh.');
  }

  const zip = new JSZip();
  const { safeTitle, safeAuthor, slug } = normalizePackMeta(meta);
  let audioCount = 0;

  stickers.forEach((sticker, idx) => {
    const fileIndex = String(idx + 1).padStart(2, '0');
    zip.file(`${fileIndex}.${sticker.fileExtension}`, sticker.blob);
    if (sticker.audioBlob) {
      zip.file(`${fileIndex}.wav`, sticker.audioBlob);
      audioCount += 1;
    }
  });

  zip.file(
    'info.txt',
    `Judul: ${safeTitle}\nPembuat: ${safeAuthor}\nTotal Stiker: ${stickers.length}\nStiker Bersuara: ${audioCount}\n`,
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${slug}-stiker-suara.zip`,
    audioCount,
  };
}
