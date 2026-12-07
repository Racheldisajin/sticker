import { useEffect, useState } from 'react';
import { BotStatusResponse } from '../hooks/useWhatsappBot';
import { buildWaMeUrl } from '../lib/waLinks';
import { GeneratedSticker, WaSendMode } from '../types/sticker';

interface AddToWaModalProps {
  open: boolean;
  sticker: GeneratedSticker | null;
  myWaPhone: string;
  onMyWaPhoneChange: (val: string) => void;
  onOpenWaMe: (sticker: GeneratedSticker, phone: string) => void;
  botUrl: string;
  onBotUrlChange: (val: string) => void;
  botToken: string;
  onBotTokenChange: (val: string) => void;
  targetRecipient: string;
  onTargetRecipientChange: (val: string) => void;
  sendMode: WaSendMode;
  onSendModeChange: (val: WaSendMode) => void;
  botState: BotStatusResponse | null;
  isChecking: boolean;
  isSending: boolean;
  isRequestingCode: boolean;
  pairingCode: string | null;
  connectError: string | null;
  sendNotice: string | null;
  onCheckStatus: () => void;
  onRequestPairingCode: (phone: string) => void;
  onSendNow: () => void;
  onDownloadFile: (sticker: GeneratedSticker) => void;
  onShareToWa: (sticker: GeneratedSticker) => void;
  onAddToPack: (sticker: GeneratedSticker) => void;
  onExportPackNow: () => void;
  packCount: number;
  onClose: () => void;
}

export function AddToWaModal({
  open,
  sticker,
  myWaPhone,
  onMyWaPhoneChange,
  onOpenWaMe,
  botUrl,
  onBotUrlChange,
  botToken,
  onBotTokenChange,
  targetRecipient,
  onTargetRecipientChange,
  sendMode,
  onSendModeChange,
  botState,
  isChecking,
  isSending,
  isRequestingCode,
  pairingCode,
  connectError,
  sendNotice,
  onCheckStatus,
  onRequestPairingCode,
  onSendNow,
  onDownloadFile,
  onShareToWa,
  onAddToPack,
  onExportPackNow,
  packCount,
  onClose,
}: AddToWaModalProps) {
  const [tab, setTab] = useState<'wame' | 'bot'>('wame');
  const [phoneInput, setPhoneInput] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open || !sticker) return null;

  const isConnected = botState?.status === 'connected';
  const waMePreviewUrl = buildWaMeUrl(myWaPhone);
  const isVideoSticker = sticker.fileExtension !== 'webp';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-to-wa-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div>
            <h2 id="add-to-wa-title" className="text-lg font-bold">
              Tambahkan Stiker ke WhatsApp
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Unduh file stiker (.{sticker.fileExtension}) dan langsung buka WhatsApp melalui tautan wa.me.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog Tambahkan ke WA"
            className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            Tutup
          </button>
        </div>

        <div role="tablist" aria-label="Metode simpan ke WA" className="mt-4 grid grid-cols-2 gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'wame'}
            onClick={() => setTab('wame')}
            className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
              tab === 'wame'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            Lewat wa.me (Tanpa Server)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bot'}
            onClick={() => setTab('bot')}
            className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
              tab === 'bot'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            Kirim Otomatis (Bot WA)
          </button>
        </div>

        {tab === 'wame' ? (
          <div role="tabpanel" className="mt-4 space-y-4 text-xs">
            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
              <label htmlFor="wame-phone-input" className="block font-bold text-[var(--text-primary)]">
                Nomor WhatsApp Anda / Tujuan (Opsional)
              </label>
              <p className="mt-1 text-[var(--text-secondary)]">
                Masukkan nomor WA agar chat langsung terbuka di{' '}
                <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                  {waMePreviewUrl}
                </span>
                . Kosongkan jika ingin memilih chat sendiri di WhatsApp.
              </p>

              <input
                id="wame-phone-input"
                type="tel"
                value={myWaPhone}
                onChange={(e) => onMyWaPhoneChange(e.target.value)}
                placeholder="Misal: 081234567890 atau kosongkan"
                className="font-mono-num mt-2.5 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-sm"
              />

              <button
                type="button"
                onClick={() => onOpenWaMe(sticker, myWaPhone)}
                className="mt-3 min-h-[44px] w-full rounded-md bg-[var(--accent-bg)] px-4 text-sm font-bold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                {`Unduh .${sticker.fileExtension} & Buka ${waMePreviewUrl.replace('https://', '')}`}
              </button>

              <p className="mt-2.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {isVideoSticker
                  ? `Video stiker (.${sticker.fileExtension}) berisi gambar dan suara asli. Setelah chat terbuka, di WhatsApp HP pilih Stiker > Buat (+) lalu pilih video ini agar suaranya tetap ada.`
                  : 'Tautan wa.me akan membuka chat WhatsApp setelah file .webp terunduh. Di WA Web/Desktop, klik ikon Stiker > Buat (+) lalu pilih file .webp tersebut.'}
              </p>
            </div>

            <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
              <p className="font-bold text-[var(--text-primary)]">Opsi Simpan Lainnya</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onShareToWa(sticker)}
                  className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold hover:bg-[var(--bg-page)]"
                >
                  Bagikan ke WA (HP)
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadFile(sticker)}
                  className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold hover:bg-[var(--bg-page)]"
                >
                  Unduh .{sticker.fileExtension} Saja
                </button>
                {!isVideoSticker && (
                  <button
                    type="button"
                    onClick={() => onAddToPack(sticker)}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold hover:bg-[var(--bg-page)]"
                  >
                    Simpan ke Paket ({packCount})
                  </button>
                )}
                {!isVideoSticker && packCount > 0 && (
                  <button
                    type="button"
                    onClick={onExportPackNow}
                    className="min-h-[44px] rounded-md border border-[var(--accent-bg)] bg-[var(--accent-soft)] px-3.5 text-xs font-semibold text-[var(--accent-soft-fg)]"
                  >
                    Unduh .wastickers
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div role="tabpanel" className="mt-4 space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="modal-bot-url" className="block text-xs font-semibold text-[var(--text-secondary)]">
                  URL Server Bot WA
                </label>
                <input
                  id="modal-bot-url"
                  type="url"
                  value={botUrl}
                  onChange={(e) => onBotUrlChange(e.target.value)}
                  placeholder="http://localhost:3001"
                  className="font-mono-num mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="modal-bot-token" className="block text-xs font-semibold text-[var(--text-secondary)]">
                  Token Bot (Opsional)
                </label>
                <input
                  id="modal-bot-token"
                  type="password"
                  value={botToken}
                  onChange={(e) => onBotTokenChange(e.target.value)}
                  placeholder="Kosongkan jika lokal"
                  className="mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-xs"
                />
              </div>
            </div>

            {!isConnected && (
              <button
                type="button"
                onClick={onCheckStatus}
                disabled={isChecking}
                className="min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 text-sm font-semibold hover:border-[var(--accent-bg)] disabled:opacity-50"
              >
                {isChecking ? 'Menghubungkan ke Server Bot...' : 'Cek Koneksi & Tampilkan QR / Kode Tautan'}
              </button>
            )}

            {connectError && (
              <div
                role="alert"
                className="rounded-md border border-red-300 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
              >
                <p className="font-semibold">{connectError}</p>
                <p className="mt-1.5">
                  Jalankan server bot pendamping dulu di terminal:{' '}
                  <code className="font-mono-num rounded bg-red-100 px-1.5 py-0.5 dark:bg-red-900/60">
                    cd wa-bot; npm start
                  </code>
                </p>
              </div>
            )}

            {botState?.status === 'qr' && (
              <div className="space-y-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
                {botState.qrDataUrl && (
                  <div className="flex flex-col items-center gap-3 sm:flex-row">
                    <img
                      src={botState.qrDataUrl}
                      alt="QR Code tautan WhatsApp"
                      width={160}
                      height={160}
                      className="h-[160px] w-[160px] rounded border border-[var(--border-hairline)] bg-white p-1.5"
                    />
                    <div className="text-xs leading-relaxed">
                      <p className="font-bold">Cara 1: Scan QR (jika buka dari PC)</p>
                      <p className="mt-1 text-[var(--text-secondary)]">
                        Buka WhatsApp HP &gt; Perangkat Tertaut &gt; Tautkan Perangkat &gt; arahkan ke QR ini.
                      </p>
                    </div>
                  </div>
                )}

                <div className="border-t border-[var(--border-hairline)] pt-3">
                  <p className="text-xs font-bold">Cara 2: Pakai Kode 8 Digit (jika buka dari HP)</p>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      type="tel"
                      aria-label="Nomor WhatsApp untuk kode tautan"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="081234567890"
                      className="font-mono-num min-h-[44px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => onRequestPairingCode(phoneInput)}
                      disabled={isRequestingCode || !phoneInput.trim()}
                      className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 text-xs font-semibold hover:bg-[var(--bg-page)] disabled:opacity-50"
                    >
                      {isRequestingCode ? 'Meminta...' : 'Minta Kode 8 Digit'}
                    </button>
                  </div>
                  {pairingCode && (
                    <div className="mt-2 rounded border border-[var(--accent-bg)] bg-[var(--bg-surface)] p-2.5 text-center">
                      <span className="text-[11px] text-[var(--text-secondary)]">
                        Masukkan kode ini di WhatsApp (Tautkan dengan nomor telepon):
                      </span>
                      <div className="font-mono-num mt-1 text-xl font-bold tracking-widest text-[var(--accent-bg)]">
                        {pairingCode}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {isConnected && (
              <div className="space-y-3 rounded-md border border-teal-300 bg-teal-50/70 p-4 dark:border-teal-800 dark:bg-teal-950/30">
                <p className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                  Akun WA Terhubung: {botState?.user?.name || 'WhatsApp Anda'}
                </p>
                <div>
                  <label htmlFor="modal-target-recipient" className="block text-xs font-semibold">
                    Tujuan (Link Saluran WA / Nomor WA)
                  </label>
                  <input
                    id="modal-target-recipient"
                    type="text"
                    value={targetRecipient}
                    onChange={(e) => onTargetRecipientChange(e.target.value)}
                    placeholder="https://whatsapp.com/channel/... atau kosongkan"
                    className="font-mono-num mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs"
                  />
                </div>
                <div>
                  <span className="block text-xs font-semibold">Format Kirim Video</span>
                  <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => onSendModeChange('sound-sticker')}
                      className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${
                        sendMode === 'sound-sticker'
                          ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      Stiker Suara (WebP .sa)
                    </button>
                    <button
                      type="button"
                      onClick={() => onSendModeChange('video-square')}
                      className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${
                        sendMode === 'video-square'
                          ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                          : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                      }`}
                    >
                      Video Kotak 1:1 (MP4 Bersuara)
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={onSendNow}
                  className="min-h-[44px] w-full rounded-md bg-[var(--accent-bg)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {isSending
                    ? 'Mengirim ke WA...'
                    : targetRecipient.includes('whatsapp.com/channel/') || targetRecipient.includes('@newsletter')
                      ? 'Kirim Stiker ke Saluran WA Sekarang'
                      : 'Kirim ke Akun WA Saya Sekarang'}
                </button>
              </div>
            )}

            {sendNotice && (
              <div role="status" className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
                {sendNotice}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
