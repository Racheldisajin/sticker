import { FormEvent, useRef, useState } from 'react';
import {
  convertLineItemToSticker,
  fetchLineStickerPack,
  LineStickerItem,
  LineStickerPack,
} from '../lib/lineSticker';
import { GeneratedSticker, WA_MAX_PACK_STICKERS } from '../types/sticker';

interface LineStickerPanelProps {
  botUrl: string;
  botConnected: boolean;
  onGeneratedSingle: (sticker: GeneratedSticker) => void;
  onExportPackBatch: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => Promise<void>;
  onSendPackBatch: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => Promise<boolean>;
  onError: (msg: string | null) => void;
}

const SAMPLE_LINKS = [
  { label: 'Contoh Bersuara', url: 'https://store.line.me/stickershop/product/5479/en' },
  { label: 'Contoh Animasi', url: 'https://store.line.me/stickershop/product/9775/en' },
  { label: 'Contoh Statis', url: 'https://store.line.me/stickershop/product/25285/en' },
];

export function LineStickerPanel({
  botUrl,
  botConnected,
  onGeneratedSingle,
  onExportPackBatch,
  onSendPackBatch,
  onError,
}: LineStickerPanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [isFetching, setIsFetching] = useState(false);
  const [pack, setPack] = useState<LineStickerPack | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [includeSound, setIncludeSound] = useState(true);
  const [busyAction, setBusyAction] = useState<'single' | 'batch-export' | 'batch-wa' | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [packSuccessMsg, setPackSuccessMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const selectedItem: LineStickerItem | null =
    pack?.stickers.find((s) => s.id === selectedId) ?? pack?.stickers[0] ?? null;

  const loadPackFromUrl = async (targetUrl: string) => {
    onError(null);
    setPackSuccessMsg(null);
    setIsFetching(true);
    try {
      const loaded = await fetchLineStickerPack(targetUrl, botUrl);
      setPack(loaded);
      setSelectedId(loaded.stickers[0]?.id ?? null);
      setIncludeSound(loaded.hasSound);
    } catch (err) {
      setPack(null);
      setSelectedId(null);
      onError(err instanceof Error ? err.message : 'Gagal mengambil paket stiker LINE.');
    } finally {
      setIsFetching(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void loadPackFromUrl(urlInput);
  };

  const handleGenerateSingle = async () => {
    if (!pack || !selectedItem) return;
    onError(null);
    setPackSuccessMsg(null);
    setBusyAction('single');
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const sticker = await convertLineItemToSticker(pack, selectedItem, {
        includeSound,
        signal: controller.signal,
      });
      onGeneratedSingle(sticker);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onError(err instanceof Error ? err.message : 'Gagal mengonversi stiker LINE.');
      }
    } finally {
      setBusyAction(null);
      abortRef.current = null;
    }
  };

  const convertPackStickers = async (signal: AbortSignal): Promise<GeneratedSticker[]> => {
    if (!pack || pack.stickers.length === 0) return [];
    const items = pack.stickers.slice(0, WA_MAX_PACK_STICKERS);
    setBatchProgress({ done: 0, total: items.length });

    const results: (GeneratedSticker | null)[] = new Array(items.length).fill(null);
    let cursor = 0;
    let finished = 0;

    const worker = async () => {
      while (cursor < items.length) {
        if (signal.aborted) {
          throw new DOMException('Proses dibatalkan', 'AbortError');
        }
        const idx = cursor++;
        const converted = await convertLineItemToSticker(pack, items[idx], {
          includeSound,
          signal,
        });
        results[idx] = converted;
        finished += 1;
        setBatchProgress({ done: finished, total: items.length });
      }
    };

    await Promise.all([worker(), worker()]);
    const finalStickers = results.filter((s): s is GeneratedSticker => s !== null);
    if (finalStickers.length === 0) {
      throw new Error('Tidak ada stiker LINE yang berhasil dikonversi.');
    }
    return finalStickers;
  };

  const handleBuildFullPack = async (mode: 'export' | 'wa') => {
    if (!pack || pack.stickers.length === 0) return;
    onError(null);
    setPackSuccessMsg(null);
    setBusyAction(mode === 'wa' ? 'batch-wa' : 'batch-export');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const finalStickers = await convertPackStickers(controller.signal);
      const meta = { title: pack.title, author: pack.author };

      if (mode === 'wa') {
        const sent = await onSendPackBatch(finalStickers, meta);
        onGeneratedSingle(finalStickers[0]);
        if (sent) {
          setPackSuccessMsg(
            `Paket ${finalStickers.length} stiker sudah dikirim langsung ke WA Anda. Ketuk paket di WhatsApp untuk menambahkannya.`,
          );
        }
      } else {
        await onExportPackBatch(finalStickers, meta);
        onGeneratedSingle(finalStickers[0]);
        setPackSuccessMsg(
          `Berhasil membuat paket ${finalStickers.length} stiker (.wastickers).`,
        );
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onError(err instanceof Error ? err.message : 'Gagal membuat paket stiker LINE.');
      }
    } finally {
      setBusyAction(null);
      setBatchProgress(null);
      abortRef.current = null;
    }
  };

  return (
    <div className="mt-4 space-y-3">
      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="line-url-input" className="sr-only">
          Link paket stiker LINE
        </label>
        <input
          id="line-url-input"
          type="text"
          value={urlInput}
          onChange={(e) => setUrlInput(e.target.value)}
          placeholder="Tempel link store.line.me / line.me/S/sticker/..."
          className="min-h-[44px] flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
        />
        <button
          type="submit"
          disabled={isFetching || !urlInput.trim()}
          className="min-h-[44px] shrink-0 rounded-lg bg-[#2563eb] px-4 text-xs font-bold text-white transition-colors hover:bg-[#1d4ed8] disabled:opacity-50"
        >
          {isFetching ? 'Memuat...' : 'Ambil Paket'}
        </button>
      </form>

      {!pack && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {SAMPLE_LINKS.map((sample) => (
            <button
              key={sample.url}
              type="button"
              onClick={() => {
                setUrlInput(sample.url);
                void loadPackFromUrl(sample.url);
              }}
              className="min-h-[44px] px-1.5 text-xs font-semibold text-[var(--text-secondary)] underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
            >
              {sample.label}
            </button>
          ))}
        </div>
      )}

      {pack && (
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-page)] p-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-sm font-bold">{pack.title}</p>
              <p className="truncate text-xs text-[var(--text-secondary)]">
                {pack.author} • {pack.stickers.length} stiker
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold">
              {pack.hasAnimation && (
                <span className="rounded bg-[#2563eb]/15 px-2 py-0.5 text-[#3b82f6]">
                  Animasi
                </span>
              )}
              {pack.hasSound && (
                <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[var(--accent-soft-fg)]">
                  Bersuara
                </span>
              )}
              {!pack.hasAnimation && !pack.hasSound && (
                <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[var(--text-secondary)]">
                  Statis
                </span>
              )}
            </div>
          </div>

          {pack.hasSound && (
            <label
              htmlFor="line-include-sound"
              className="mt-2.5 flex min-h-[44px] items-center gap-2.5 border-t border-[var(--border-hairline)] pt-2 text-xs font-semibold"
            >
              <input
                id="line-include-sound"
                type="checkbox"
                checked={includeSound}
                onChange={(e) => setIncludeSound(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              Sertakan suara stiker LINE (mode Sound Sticker)
            </label>
          )}

          <div
            role="listbox"
            aria-label="Pilih stiker dari paket LINE"
            className="mt-3 grid max-h-[220px] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5"
          >
            {pack.stickers.map((item, idx) => {
              const isSelected = selectedItem?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => setSelectedId(item.id)}
                  className={`relative flex aspect-square min-h-[44px] items-center justify-center rounded-lg border p-1 transition-colors ${
                    isSelected
                      ? 'border-[#2563eb] bg-[#2563eb]/10'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <img
                    src={item.previewUrl}
                    alt={`${pack.title} #${idx + 1}`}
                    loading="lazy"
                    className="h-full w-full object-contain"
                  />
                  {pack.hasSound && includeSound && (
                    <span
                      aria-hidden="true"
                      className="absolute right-1 bottom-1 rounded bg-slate-900/75 px-1 text-[10px] text-white"
                    >
                      🔊
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-3 space-y-2">
            {busyAction ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="min-h-[48px] w-full rounded-lg border border-red-400 text-sm font-bold text-red-500 hover:bg-red-500/10"
              >
                {batchProgress
                  ? `Batal (Mengonversi ${batchProgress.done}/${batchProgress.total} stiker...)`
                  : 'Batal (Mengonversi stiker...)'}
              </button>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={handleGenerateSingle}
                    disabled={!selectedItem}
                    className="min-h-[48px] rounded-lg bg-[#2563eb] px-4 text-xs font-bold text-white transition-colors hover:bg-[#1d4ed8] disabled:opacity-50 sm:text-sm"
                  >
                    Generate Stiker Ini
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleBuildFullPack('export')}
                    className="min-h-[48px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-bold hover:bg-[var(--bg-subtle)] sm:text-sm"
                  >
                    Unduh .wastickers ({Math.min(pack.stickers.length, WA_MAX_PACK_STICKERS)})
                  </button>
                </div>

                {botConnected && (
                  <button
                    type="button"
                    onClick={() => void handleBuildFullPack('wa')}
                    className="min-h-[48px] w-full rounded-lg bg-[var(--accent-bg)] px-4 text-xs font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] sm:text-sm"
                  >
                    Kirim Paket Langsung ke WA Saya ({Math.min(pack.stickers.length, WA_MAX_PACK_STICKERS)} stiker)
                  </button>
                )}
              </>
            )}
          </div>

          {packSuccessMsg && (
            <p role="status" className="mt-2.5 text-center text-xs font-semibold text-emerald-500">
              {packSuccessMsg}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
