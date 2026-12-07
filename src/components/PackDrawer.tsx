import { formatBytes } from '../lib/canvasRenderer';
import {
  GeneratedSticker,
  StickerPackMeta,
  WA_MAX_PACK_STICKERS,
  WA_MIN_PACK_STICKERS,
} from '../types/sticker';

interface PackDrawerProps {
  stickers: GeneratedSticker[];
  meta: StickerPackMeta;
  onMetaChange: (next: StickerPackMeta) => void;
  onRemoveSticker: (id: string) => void;
  onClearPack: () => void;
  onDownloadSingle: (sticker: GeneratedSticker) => void;
  onExportPack: () => void;
  isExportingPack: boolean;
  packError: string | null;
  botConnected?: boolean;
  isSendingPack?: boolean;
  onSendPackToWa?: () => void;
  sendPackNotice?: string | null;
}

export function PackDrawer({
  stickers,
  meta,
  onMetaChange,
  onRemoveSticker,
  onClearPack,
  onDownloadSingle,
  onExportPack,
  isExportingPack,
  packError,
  botConnected = false,
  isSendingPack = false,
  onSendPackToWa,
  sendPackNotice,
}: PackDrawerProps) {
  const staticCount = stickers.filter((s) => s.kind === 'image').length;
  const animatedCount = stickers.filter((s) => s.kind === 'video').length;
  const hasMixedKinds = staticCount > 0 && animatedCount > 0;
  const meetsMinCount = stickers.length >= WA_MIN_PACK_STICKERS;

  return (
    <section
      id="paket-stiker"
      aria-labelledby="pack-heading"
      className="mt-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="pack-heading" className="text-base font-bold">
            Paket Stiker WhatsApp ({stickers.length}/{WA_MAX_PACK_STICKERS})
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Kumpulkan minimal {WA_MIN_PACK_STICKERS} stiker untuk ekspor file .wastickers ke HP Anda.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {stickers.length > 0 && (
            <button
              type="button"
              onClick={onClearPack}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3.5 text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              Kosongkan
            </button>
          )}
          <button
            type="button"
            onClick={onExportPack}
            disabled={stickers.length === 0 || isExportingPack}
            className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 text-sm font-semibold hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            {isExportingPack ? 'Membuat .wastickers...' : 'Unduh .wastickers'}
          </button>
          {onSendPackToWa && (
            <button
              type="button"
              onClick={onSendPackToWa}
              disabled={stickers.length === 0 || isSendingPack || !botConnected}
              className="min-h-[44px] rounded-md bg-[var(--accent-bg)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {isSendingPack
                ? 'Mengirim Paket...'
                : botConnected
                  ? 'Kirim Paket ke WA Saya'
                  : 'Bot WA Offline'}
            </button>
          )}
        </div>
      </div>

      {sendPackNotice && (
        <div
          role="status"
          className="mt-4 rounded-md border border-teal-300 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
        >
          {sendPackNotice}
        </div>
      )}

      {packError && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          {packError}
        </div>
      )}

      {hasMixedKinds && (
        <div
          role="status"
          className="mt-4 rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
        >
          Catatan WhatsApp: Paket Anda berisi {staticCount} stiker foto dan {animatedCount} stiker video. WhatsApp mewajibkan satu paket hanya berisi stiker foto saja atau stiker animasi saja agar bisa diimpor.
        </div>
      )}

      {!hasMixedKinds && stickers.length > 0 && !meetsMinCount && (
        <div className="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          Tambahkan {WA_MIN_PACK_STICKERS - stickers.length} stiker lagi agar memenuhi syarat minimal 3 stiker untuk impor paket di WhatsApp. File .wastickers tetap dapat diekspor sekarang untuk pratinjau.
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="pack-title" className="block text-xs font-semibold text-[var(--text-secondary)]">
            Nama Paket
          </label>
          <input
            id="pack-title"
            type="text"
            maxLength={64}
            value={meta.title}
            onChange={(e) => onMetaChange({ ...meta, title: e.target.value })}
            placeholder="Misal: Stiker Harian"
            className="mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>
        <div>
          <label htmlFor="pack-author" className="block text-xs font-semibold text-[var(--text-secondary)]">
            Nama Pembuat
          </label>
          <input
            id="pack-author"
            type="text"
            maxLength={64}
            value={meta.author}
            onChange={(e) => onMetaChange({ ...meta, author: e.target.value })}
            placeholder="Misal: Budi"
            className="mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm text-[var(--text-primary)]"
          />
        </div>
      </div>

      {stickers.length === 0 ? (
        <div className="mt-5 rounded-md border border-dashed border-[var(--border-hairline)] px-4 py-8 text-center">
          <p className="text-sm font-medium text-[var(--text-primary)]">
            Belum ada stiker di paket
          </p>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Buat stiker foto atau MP4 di atas, lalu klik Simpan ke Paket WA.
          </p>
        </div>
      ) : (
        <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6">
          {stickers.map((item, idx) => (
            <li
              key={item.id}
              className="flex flex-col rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] p-2"
            >
              <div className="sticker-checkerboard relative aspect-square w-full overflow-hidden rounded border border-[var(--border-hairline)]">
                <img
                  src={item.previewUrl}
                  alt={`Stiker paket nomor ${idx + 1}`}
                  width={512}
                  height={512}
                  className="h-full w-full object-contain"
                />
                <span className="font-mono-num absolute top-1 left-1 rounded bg-slate-900/80 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  {item.kind === 'video' ? 'ANIM' : 'FOTO'}
                </span>
              </div>

              <div className="mt-2 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                <span className="font-mono-num">{formatBytes(item.sizeBytes)}</span>
                <span>#{idx + 1}</span>
              </div>

              <div className="mt-2 grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onDownloadSingle(item)}
                  aria-label={`Unduh stiker ${idx + 1}`}
                  className="min-h-[44px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium hover:bg-[var(--bg-subtle)]"
                >
                  Unduh
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveSticker(item.id)}
                  aria-label={`Hapus stiker ${idx + 1} dari paket`}
                  className="min-h-[44px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs font-medium text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/40"
                >
                  Hapus
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
