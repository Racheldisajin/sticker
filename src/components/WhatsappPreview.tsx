import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../lib/canvasRenderer';
import { GeneratedSticker, WA_MAX_PACK_STICKERS } from '../types/sticker';

interface WhatsappPreviewProps {
  sticker: GeneratedSticker | null;
  packCount: number;
  isInPack: boolean;
  isBotConnected: boolean;
  botUserName?: string;
  isSendingToWa: boolean;
  waSendNotice: string | null;
  shareNotice: string | null;
  onPrimaryAddToWa: (sticker: GeneratedSticker) => void;
  onOpenWaMeDirect: (sticker: GeneratedSticker) => void;
  onDownload: (sticker: GeneratedSticker) => void;
  onDownloadAudio: (sticker: GeneratedSticker) => void;
  onShareToWa: (sticker: GeneratedSticker) => void;
  onAddToPack: (sticker: GeneratedSticker) => void;
  onOpenGuide: () => void;
}

export function WhatsappPreview({
  sticker,
  packCount,
  isInPack,
  isBotConnected,
  botUserName,
  isSendingToWa,
  waSendNotice,
  shareNotice,
  onPrimaryAddToWa,
  onOpenWaMeDirect,
  onDownload,
  onDownloadAudio,
  onShareToWa,
  onAddToPack,
  onOpenGuide,
}: WhatsappPreviewProps) {
  const [waDarkChat, setWaDarkChat] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    setIsPlayingAudio(false);
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
  }, [sticker?.id]);

  const handleToggleAudio = () => {
    const el = audioRef.current;
    if (!el || !sticker?.audioPreviewUrl) return;
    if (isPlayingAudio) {
      el.pause();
      el.currentTime = 0;
      setIsPlayingAudio(false);
    } else {
      el.currentTime = 0;
      el.play()
        .then(() => setIsPlayingAudio(true))
        .catch(() => setIsPlayingAudio(false));
    }
  };

  const isVideoSticker = sticker ? sticker.fileExtension !== 'webp' : false;
  const isOverLimit =
    sticker && sticker.maxBytes ? sticker.sizeBytes > sticker.maxBytes : false;
  const packFull = packCount >= WA_MAX_PACK_STICKERS;

  return (
    <aside
      aria-label="Pratinjau dan simpan ke WhatsApp"
      className="flex flex-col rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <h2 className="text-base font-bold">Hasil &amp; Simpan ke WA</h2>
        <button
          type="button"
          onClick={() => setWaDarkChat((prev) => !prev)}
          className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
        >
          {waDarkChat ? 'Chat Terang' : 'Chat Gelap'}
        </button>
      </div>

      {/* Realistic WA Chat Preview Surface */}
      <div
        className={`mt-4 rounded-lg border p-4 transition-colors ${
          waDarkChat
            ? 'border-slate-700 bg-[#0b141a] text-slate-100'
            : 'border-stone-200 bg-[#efeae2] text-slate-900'
        }`}
      >
        <div
          className={`mb-3 flex items-center justify-between rounded px-3 py-1.5 text-xs font-medium ${
            waDarkChat ? 'bg-[#202c33] text-slate-200' : 'bg-white text-slate-800 shadow-xs'
          }`}
        >
          <span>Pratinjau Chat WA</span>
          <span className="font-mono-num text-[11px] opacity-80">
            {sticker
              ? `512x512 ${sticker.fileExtension.toUpperCase()}`
              : '512x512'}
          </span>
        </div>

        <div className="flex flex-col gap-2.5">
          <div
            className={`max-w-[78%] self-start rounded-lg rounded-tl-none px-3 py-2 text-xs ${
              waDarkChat ? 'bg-[#202c33] text-slate-100' : 'bg-white text-slate-800 shadow-xs'
            }`}
          >
            Mana stiker barunya?
          </div>

          <div className="flex flex-col items-end self-end">
            {sticker ? (
              <div className="flex flex-col items-end">
                <div className="relative">
                  {isVideoSticker ? (
                    <video
                      src={sticker.previewUrl}
                      width={188}
                      height={188}
                      loop
                      playsInline
                      controls
                      aria-label="Pratinjau stiker video MP4 bersuara di chat WhatsApp"
                      className="h-[188px] w-[188px] rounded-md bg-black/10 object-contain"
                    />
                  ) : (
                    <>
                      <img
                        src={sticker.previewUrl}
                        alt="Pratinjau stiker hasil generate di chat WhatsApp"
                        width={168}
                        height={168}
                        className="h-[168px] w-[168px] object-contain"
                      />
                      {sticker.audioPreviewUrl && (
                        <button
                          type="button"
                          onClick={handleToggleAudio}
                          aria-label={isPlayingAudio ? 'Hentikan suara stiker' : 'Putar suara stiker'}
                          className="absolute right-1 bottom-1 inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-full bg-slate-900/85 px-2.5 text-xs font-semibold text-white shadow-sm hover:bg-slate-900"
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                            <path
                              d="M11 5L6 9H2V15H6L11 19V5Z"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinejoin="round"
                            />
                            <path
                              d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.5 6C21 8.8 21 15.2 18.5 18"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                          </svg>
                          <span>{isPlayingAudio ? 'Stop' : 'Suara'}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>

                <span
                  className={`font-mono-num mt-1 rounded px-2 py-0.5 text-[10px] ${
                    waDarkChat
                      ? 'bg-[#005c4b] text-emerald-100'
                      : 'bg-[#d9fdd3] text-slate-800'
                  }`}
                >
                  {isVideoSticker
                    ? `Video ${sticker.fileExtension.toUpperCase()} - ${formatBytes(sticker.sizeBytes)}`
                    : `Foto WebP - ${formatBytes(sticker.sizeBytes)}`}
                </span>
              </div>
            ) : (
              <div
                className={`flex h-[168px] w-[168px] items-center justify-center rounded-lg border border-dashed p-3 text-center text-xs ${
                  waDarkChat
                    ? 'border-slate-600 bg-[#111b21] text-slate-300'
                    : 'border-stone-400 bg-white/70 text-slate-700'
                }`}
              >
                Klik tombol Buat Stiker untuk melihat hasil siap kirim.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Visible Audio Clip Player for Photo + Custom Audio */}
      {sticker && !isVideoSticker && sticker.audioPreviewUrl && (
        <div className="mt-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
          <div className="mb-1.5 flex items-center justify-between text-xs font-semibold">
            <span>Pratinjau Audio Stiker</span>
            <span className="font-mono-num text-[11px] text-[var(--text-secondary)]">
              {sticker.audioDurationMs ? `${(sticker.audioDurationMs / 1000).toFixed(1)} dtk` : ''}
            </span>
          </div>
          <audio
            ref={audioRef}
            controls
            src={sticker.audioPreviewUrl}
            onPlay={() => setIsPlayingAudio(true)}
            onPause={() => setIsPlayingAudio(false)}
            onEnded={() => setIsPlayingAudio(false)}
            className="h-10 w-full"
          />
        </div>
      )}

      {/* Size & Compliance Readout */}
      {sticker && (
        <div className="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--text-primary)]">
              Ukuran File {sticker.fileExtension.toUpperCase()}
            </span>
            <span
              className={`font-mono-num font-semibold ${
                isOverLimit
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-teal-800 dark:text-teal-300'
              }`}
            >
              {sticker.maxBytes
                ? `${formatBytes(sticker.sizeBytes)} / ${formatBytes(sticker.maxBytes)}`
                : formatBytes(sticker.sizeBytes)}
            </span>
          </div>
          {sticker.maxBytes ? (
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-300 dark:bg-slate-700">
              <div
                className={`h-full transition-all ${
                  isOverLimit ? 'bg-amber-600' : 'bg-[var(--accent-bg)]'
                }`}
                style={{
                  width: `${Math.min(100, Math.round((sticker.sizeBytes / sticker.maxBytes) * 100))}%`,
                }}
              />
            </div>
          ) : null}
          <p className="mt-2 text-[11px] text-[var(--text-secondary)]">
            {isVideoSticker
              ? `Format video ${sticker.fileExtension.toUpperCase()} 512x512${
                  sticker.audioBlob ? ' dengan suara asli' : ' (tanpa trek audio)'
                }${sticker.durationMs ? ` (${(sticker.durationMs / 1000).toFixed(1)} dtk)` : ''}.`
              : isOverLimit
                ? 'Ukuran melebihi batas ideal 100 KB untuk stiker foto WebP.'
                : 'Memenuhi batas ukuran standar stiker foto WhatsApp.'}
          </p>
        </div>
      )}

      {/* Primary CTA: Tambahkan ke WA */}
      <div className="mt-4 flex flex-col gap-2.5">
        <button
          type="button"
          disabled={!sticker || isSendingToWa}
          onClick={() => sticker && onPrimaryAddToWa(sticker)}
          className="min-h-[44px] w-full rounded-md bg-[var(--accent-bg)] px-4 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {isSendingToWa
            ? 'Mengirim ke WhatsApp...'
            : isBotConnected
              ? `Tambahkan ke WA (${botUserName || 'Terhubung'})`
              : 'Tambahkan ke WA (wa.me)'}
        </button>

        {waSendNotice && (
          <div
            role="status"
            className="rounded-md border border-teal-300 bg-teal-50 p-3 text-xs font-medium text-teal-900 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
          >
            {waSendNotice}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={!sticker}
            onClick={() => sticker && onOpenWaMeDirect(sticker)}
            className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            Buka wa.me
          </button>

          <button
            type="button"
            disabled={!sticker}
            onClick={() => sticker && onDownload(sticker)}
            className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
          >
            {sticker ? `Unduh .${sticker.fileExtension}` : 'Unduh File'}
          </button>
        </div>

        <button
          type="button"
          disabled={!sticker}
          onClick={() => sticker && onShareToWa(sticker)}
          className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
        >
          Bagikan ke WA (HP)
        </button>

        {!isVideoSticker && sticker?.audioBlob && (
          <button
            type="button"
            onClick={() => onDownloadAudio(sticker)}
            className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            Unduh Klip Audio (.wav)
          </button>
        )}

        {!isVideoSticker ? (
          <button
            type="button"
            disabled={!sticker || isInPack || packFull}
            onClick={() => sticker && onAddToPack(sticker)}
            className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-bg)] disabled:opacity-50"
          >
            {isInPack
              ? 'Sudah di Paket WA'
              : packFull
                ? 'Paket Penuh (30/30)'
                : 'Simpan ke Paket (.wastickers)'}
          </button>
        ) : (
          <p className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
            Stiker MP4 langsung disimpan dengan suaranya. Di WhatsApp HP, buka Stiker &gt; Buat (+) lalu pilih file video hasil unduhan untuk dijadikan Sound Sticker.
          </p>
        )}
      </div>

      {shareNotice && (
        <div
          role="status"
          className="mt-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]"
        >
          {shareNotice}
        </div>
      )}

      <button
        type="button"
        onClick={onOpenGuide}
        className="mt-4 min-h-[44px] w-full rounded-md border border-transparent text-left text-xs font-semibold text-[var(--accent-bg)] underline-offset-4 hover:underline"
      >
        Cara memasukkan stiker ke WhatsApp
      </button>
    </aside>
  );
}
