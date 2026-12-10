import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  convertLineItemToSticker,
  fetchLineStickerPack,
  LineStickerItem,
  LineStickerPack,
} from '../lib/lineSticker';
import { GeneratedSticker, WA_MAX_PACK_STICKERS, WA_MIN_PACK_STICKERS } from '../types/sticker';

interface LineStickerPanelProps {
  botUrl: string;
  botConnected: boolean;
  onGeneratedSingle: (sticker: GeneratedSticker, options?: { autoPlayAudio?: boolean }) => void;
  onSyncBatchStickers: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => void;
  onExportPackBatch: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => Promise<void>;
  onExportAudioZipBatch: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => Promise<void>;
  onSendPackBatch: (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => Promise<boolean>;
  onSendSoundBatchToWa: (
    stickers: GeneratedSticker[],
    target: 'self' | 'channel',
    options?: {
      onProgress?: (done: number, total: number) => void;
      signal?: AbortSignal;
    },
  ) => Promise<{ sentCount: number; audioSentCount: number; failedCount: number }>;
  onError: (msg: string | null) => void;
}

const SAMPLE_LINKS = [
  { label: 'Contoh Bersuara', url: 'https://store.line.me/stickershop/product/5479/en' },
  { label: 'Contoh Animasi', url: 'https://store.line.me/stickershop/product/9775/en' },
  { label: 'Contoh Statis', url: 'https://store.line.me/stickershop/product/25285/en' },
];

type BusyAction = 'single' | 'generate-all' | 'send-sound-self' | 'send-sound-channel' | 'batch-pack' | null;

export function LineStickerPanel({
  botUrl,
  botConnected,
  onGeneratedSingle,
  onSyncBatchStickers,
  onExportPackBatch,
  onExportAudioZipBatch,
  onSendPackBatch,
  onSendSoundBatchToWa,
  onError,
}: LineStickerPanelProps) {
  const [urlInput, setUrlInput] = useState('');
  const [isFetching, setIsFetching] = useState(false);
  const [pack, setPack] = useState<LineStickerPack | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [includeSound, setIncludeSound] = useState(true);
  const [generatedBatch, setGeneratedBatch] = useState<GeneratedSticker[]>([]);
  const [activeBatchStickerId, setActiveBatchStickerId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [packSuccessMsg, setPackSuccessMsg] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const selectedItem: LineStickerItem | null =
    pack?.stickers.find((s) => s.id === selectedId) ?? pack?.stickers[0] ?? null;

  const soundCount = generatedBatch.filter((s) => Boolean(s.audioBlob)).length;

  const loadPackFromUrl = async (targetUrl: string) => {
    onError(null);
    setPackSuccessMsg(null);
    setGeneratedBatch([]);
    setActiveBatchStickerId(null);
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
      onGeneratedSingle(sticker, { autoPlayAudio: Boolean(sticker.audioBlob) });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onError(err instanceof Error ? err.message : 'Gagal mengonversi stiker LINE.');
      }
    } finally {
      setBusyAction(null);
      abortRef.current = null;
    }
  };

  const handleGenerateAllStickers = async () => {
    if (!pack || pack.stickers.length === 0) return;
    onError(null);
    setPackSuccessMsg(null);
    setBusyAction('generate-all');
    const items = pack.stickers;
    setBatchProgress({ done: 0, total: items.length });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const results: (GeneratedSticker | null)[] = new Array(items.length).fill(null);
      let cursor = 0;
      let finished = 0;

      const worker = async () => {
        while (cursor < items.length) {
          if (controller.signal.aborted) {
            throw new DOMException('Proses dibatalkan', 'AbortError');
          }
          const idx = cursor++;
          const converted = await convertLineItemToSticker(pack, items[idx], {
            includeSound,
            signal: controller.signal,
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

      const meta = { title: pack.title, author: pack.author };
      setGeneratedBatch(finalStickers);
      setActiveBatchStickerId(finalStickers[0].id);
      onSyncBatchStickers(finalStickers, meta);
      onGeneratedSingle(finalStickers[0]);

      const audioTotal = finalStickers.filter((s) => Boolean(s.audioBlob)).length;
      setPackSuccessMsg(
        audioTotal > 0
          ? `Berhasil generate ${finalStickers.length} stiker (${audioTotal} bersuara). Ketuk stiker mana saja untuk putar suara atau kirim semuanya ke WA.`
          : `Berhasil generate ${finalStickers.length} stiker LINE.`,
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onError(err instanceof Error ? err.message : 'Gagal mengonversi semua stiker LINE.');
      }
    } finally {
      setBusyAction(null);
      setBatchProgress(null);
      abortRef.current = null;
    }
  };

  const handleSendSoundBatch = async (target: 'self' | 'channel') => {
    if (generatedBatch.length === 0) return;
    onError(null);
    setPackSuccessMsg(null);
    setBusyAction(target === 'channel' ? 'send-sound-channel' : 'send-sound-self');
    setBatchProgress({ done: 0, total: generatedBatch.length });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const { sentCount, audioSentCount, failedCount } = await onSendSoundBatchToWa(
        generatedBatch,
        target,
        {
          signal: controller.signal,
          onProgress: (done, total) => setBatchProgress({ done, total }),
        },
      );
      if (sentCount > 0) {
        const destLabel = target === 'channel' ? 'saluran WA' : 'chat WA Anda';
        setPackSuccessMsg(
          `Selesai: ${sentCount}/${generatedBatch.length} stiker dikirim ke ${destLabel} (${audioSentCount} bersuara${
            failedCount > 0 ? `, ${failedCount} gagal` : ''
          }).`,
        );
      }
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        onError(err instanceof Error ? err.message : 'Gagal mengirim stiker bersuara ke WA.');
      }
    } finally {
      setBusyAction(null);
      setBatchProgress(null);
      abortRef.current = null;
    }
  };

  const handleSendVisualPack = async () => {
    if (!pack || generatedBatch.length < WA_MIN_PACK_STICKERS) return;
    onError(null);
    setPackSuccessMsg(null);
    setBusyAction('batch-pack');
    try {
      const meta = { title: pack.title, author: pack.author };
      const count = Math.min(generatedBatch.length, WA_MAX_PACK_STICKERS);
      const sent = await onSendPackBatch(generatedBatch.slice(0, count), meta);
      if (sent) {
        setPackSuccessMsg(
          `Paket visual ${count} stiker dikirim ke WA Anda. Ketuk Lihat Paket untuk menambahkannya.`,
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Gagal mengirim paket visual ke WA.');
    } finally {
      setBusyAction(null);
    }
  };

  const busyStatusLabel =
    busyAction === 'send-sound-self' || busyAction === 'send-sound-channel'
      ? batchProgress
        ? `Batal (Mengirim ${batchProgress.done}/${batchProgress.total} stiker ke WA...)`
        : 'Batal (Mengirim ke WA...)'
      : busyAction === 'batch-pack'
        ? 'Mengirim paket visual...'
        : batchProgress
          ? `Batal (Generate ${batchProgress.done}/${batchProgress.total} stiker...)`
          : 'Batal (Mengonversi stiker...)';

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
                onChange={(e) => {
                  setIncludeSound(e.target.checked);
                  setGeneratedBatch([]);
                  setActiveBatchStickerId(null);
                  setPackSuccessMsg(null);
                }}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              Sertakan suara stiker LINE (mode Sound Sticker)
            </label>
          )}

          <div
            role="listbox"
            aria-label="Pilih stiker dari paket LINE"
            className="mt-3 grid max-h-[200px] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5"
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
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  disabled={busyAction === 'batch-pack'}
                  className="min-h-[48px] w-full rounded-lg border border-red-400 text-sm font-bold text-red-500 hover:bg-red-500/10 disabled:opacity-60"
                >
                  {busyStatusLabel}
                </button>
                {batchProgress && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="h-full bg-[#2563eb] transition-all"
                      style={{
                        width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => void handleGenerateAllStickers()}
                  className="min-h-[48px] rounded-lg bg-[#2563eb] px-4 text-xs font-bold text-white transition-colors hover:bg-[#1d4ed8] sm:text-sm"
                >
                  Generate Semua ({pack.stickers.length} Stiker)
                </button>
                <button
                  type="button"
                  onClick={handleGenerateSingle}
                  disabled={!selectedItem}
                  className="min-h-[48px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-bold hover:bg-[var(--bg-subtle)] disabled:opacity-50 sm:text-sm"
                >
                  Generate 1 Stiker Dipilih
                </button>
              </div>
            )}
          </div>

          {generatedBatch.length > 0 && !busyAction && (
            <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold">
                  Hasil Generate: {generatedBatch.length} stiker
                  {soundCount > 0 ? ` (${soundCount} bersuara)` : ''}
                </span>
                <span className="text-[var(--text-secondary)]">
                  Ketuk stiker untuk pratinjau &amp; suara
                </span>
              </div>

              <div className="mt-2 grid max-h-[190px] grid-cols-4 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
                {generatedBatch.map((sticker, idx) => {
                  const isActive = activeBatchStickerId === sticker.id;
                  return (
                    <button
                      key={sticker.id}
                      type="button"
                      onClick={() => {
                        setActiveBatchStickerId(sticker.id);
                        onGeneratedSingle(sticker, { autoPlayAudio: Boolean(sticker.audioBlob) });
                      }}
                      className={`relative flex aspect-square min-h-[44px] items-center justify-center rounded-lg border p-1 transition-colors ${
                        isActive
                          ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)]/50'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <img
                        src={sticker.previewUrl}
                        alt={`Hasil stiker LINE #${idx + 1}`}
                        className="h-full w-full object-contain"
                      />
                      {sticker.audioBlob && (
                        <span
                          aria-label="Stiker bersuara"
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
                {botConnected && (
                  <>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => void handleSendSoundBatch('self')}
                        className="min-h-[48px] rounded-lg bg-[var(--accent-bg)] px-3 text-xs font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] sm:text-sm"
                      >
                        {soundCount > 0
                          ? `Kirim Semua Bersuara ke WA Saya (${generatedBatch.length})`
                          : `Kirim Semua ke WA Saya (${generatedBatch.length})`}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSendSoundBatch('channel')}
                        className="min-h-[48px] rounded-lg border border-[var(--accent-bg)] bg-[var(--accent-soft)] px-3 text-xs font-bold text-[var(--accent-soft-fg)] transition-opacity hover:opacity-90 sm:text-sm"
                      >
                        Kirim Semua ke Saluran WA
                      </button>
                    </div>

                    {soundCount > 0 && (
                      <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        Di chat pribadi/grup, suara menempel langsung di tiap stiker (format paket ZIP WA tidak mendukung audio). Di Saluran WA, suara dikirim otomatis lewat Video 1:1 MP4 atau Voice Note pendamping agar tetap bisa diputar.
                      </p>
                    )}
                  </>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onExportAudioZipBatch(generatedBatch, { title: pack.title, author: pack.author })}
                    className="min-h-[44px] flex-1 basis-[170px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    {soundCount > 0 ? 'Unduh ZIP (.webp + Audio)' : 'Unduh Semua (.zip)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onExportPackBatch(generatedBatch, { title: pack.title, author: pack.author })}
                    className="min-h-[44px] flex-1 basis-[170px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Unduh .wastickers ({Math.min(generatedBatch.length, WA_MAX_PACK_STICKERS)})
                  </button>
                  {botConnected && generatedBatch.length >= WA_MIN_PACK_STICKERS && (
                    <button
                      type="button"
                      onClick={() => void handleSendVisualPack()}
                      className="min-h-[44px] flex-1 basis-[220px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      Kirim Paket Visual ({Math.min(generatedBatch.length, WA_MAX_PACK_STICKERS)} stiker, tanpa suara)
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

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
