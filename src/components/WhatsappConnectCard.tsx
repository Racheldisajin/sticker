import { useState } from 'react';
import { BotStatusResponse, DEFAULT_CHANNEL_URL } from '../hooks/useWhatsappBot';
import { GeneratedSticker, WaSendMode } from '../types/sticker';

interface WhatsappConnectCardProps {
  sticker: GeneratedSticker | null;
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
  onLogout: () => void;
  onSendSticker: (sticker: GeneratedSticker, targetPhone: string, sendAudioToo: boolean) => void;
}

export function WhatsappConnectCard({
  sticker,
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
  onLogout,
  onSendSticker,
}: WhatsappConnectCardProps) {
  const [pairingPhone, setPairingPhone] = useState('085892753621');
  const [sendAudioToo, setSendAudioToo] = useState(true);

  const isConnected = botState?.status === 'connected';

  return (
    <section
      id="koneksi-wa"
      aria-labelledby="wa-connect-heading"
      className="mt-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5"
    >
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="wa-connect-heading" className="text-base font-bold">
            Hubungkan ke Akun WhatsApp Saya
          </h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Jika sudah terhubung, tombol Tambahkan ke WA di atas akan mengirim stiker (dan klip suaranya) langsung ke chat WhatsApp Anda.
          </p>
        </div>

        <button
          type="button"
          onClick={onCheckStatus}
          disabled={isChecking}
          className="min-h-[44px] shrink-0 rounded-md bg-[var(--accent-bg)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {isChecking ? 'Memeriksa...' : isConnected ? 'Perbarui Status' : 'Hubungkan / Scan QR'}
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="bot-server-url" className="block text-xs font-semibold text-[var(--text-secondary)]">
            URL Server Bot WA
          </label>
          <input
            id="bot-server-url"
            type="url"
            value={botUrl}
            onChange={(e) => onBotUrlChange(e.target.value)}
            placeholder="http://localhost:3001"
            className="font-mono-num mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
          />
        </div>

        <div>
          <label htmlFor="bot-server-token" className="block text-xs font-semibold text-[var(--text-secondary)]">
            Token Keamanan Bot (Opsional)
          </label>
          <input
            id="bot-server-token"
            type="password"
            value={botToken}
            onChange={(e) => onBotTokenChange(e.target.value)}
            placeholder="Kosongkan jika tidak disetel"
            className="mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
          />
        </div>
      </div>

      {connectError && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-300 bg-red-50 px-3.5 py-3 text-xs text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
        >
          <p className="font-semibold">{connectError}</p>
          {!isConnected && (
            <p className="mt-1.5 text-[11px]">
              Jalankan server pendamping di terminal komputer atau VPS Anda:{' '}
              <code className="font-mono-num rounded bg-red-100 px-1.5 py-0.5 dark:bg-red-900/60">
                cd wa-bot; npm start
              </code>
            </p>
          )}
        </div>
      )}

      {sendNotice && (
        <div
          role="status"
          className="mt-4 rounded-md border border-teal-300 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-200"
        >
          {sendNotice}
        </div>
      )}

      {!botState && !connectError && (
        <div className="mt-4 rounded-md border border-dashed border-[var(--border-hairline)] p-4 text-xs text-[var(--text-secondary)]">
          Klik <strong className="text-[var(--text-primary)]">Hubungkan / Scan QR</strong> setelah menjalankan folder <code className="font-mono-num">wa-bot</code> untuk menautkan akun WhatsApp Anda lewat QR atau Kode 8 Digit.
        </div>
      )}

      {botState?.status === 'connecting' && (
        <div role="status" className="mt-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4 text-xs">
          Sedang menyiapkan sesi WhatsApp dan QR Code...
        </div>
      )}

      {botState?.status === 'qr' && (
        <div className="mt-4 space-y-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
          {botState.qrDataUrl && (
            <div className="flex flex-col items-center gap-4 sm:flex-row">
              <img
                src={botState.qrDataUrl}
                alt="QR Code untuk menautkan akun WhatsApp"
                width={180}
                height={180}
                className="h-[180px] w-[180px] rounded border border-[var(--border-hairline)] bg-white p-2"
              />
              <div className="text-xs leading-relaxed">
                <p className="text-sm font-bold">Scan QR dari WhatsApp HP Anda</p>
                <ol className="mt-2 list-decimal space-y-1 pl-4 text-[var(--text-secondary)]">
                  <li>Buka WhatsApp di HP lalu ketuk Perangkat Tertaut (Linked Devices).</li>
                  <li>Ketuk Tautkan Perangkat dan arahkan kamera ke QR ini.</li>
                  <li>Status otomatis berubah menjadi terhubung setelah scan berhasil.</li>
                </ol>
              </div>
            </div>
          )}

          <div className="border-t border-[var(--border-hairline)] pt-4">
            <label htmlFor="card-pairing-phone" className="block text-xs font-bold">
              Atau Tautkan Memakai Kode 8 Digit (jika membuka web dari HP)
            </label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                id="card-pairing-phone"
                type="tel"
                value={pairingPhone}
                onChange={(e) => setPairingPhone(e.target.value)}
                placeholder="Masukkan nomor WA, misal 081234567890"
                className="font-mono-num min-h-[44px] flex-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-sm"
              />
              <button
                type="button"
                disabled={isRequestingCode || !pairingPhone.trim()}
                onClick={() => onRequestPairingCode(pairingPhone)}
                className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-xs font-semibold hover:bg-[var(--bg-page)] disabled:opacity-50"
              >
                {isRequestingCode ? 'Meminta Kode...' : 'Minta Kode Tautan'}
              </button>
            </div>
            {(pairingCode || botState?.pairingCode) && (
              <div className="mt-3 rounded-md border border-[var(--accent-bg)] bg-[var(--bg-surface)] p-3 text-center">
                <p className="text-xs text-[var(--text-secondary)]">
                  Masukkan kode ini di WhatsApp (Perangkat Tertaut &gt; Tautkan dengan nomor telepon):
                </p>
                <p className="font-mono-num mt-1 text-2xl font-bold tracking-widest text-[var(--accent-bg)]">
                  {pairingCode || botState?.pairingCode}
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {isConnected && (
        <div className="mt-4 space-y-4 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs">
              <span className="font-semibold text-teal-800 dark:text-teal-300">
                Terhubung ke WhatsApp
              </span>
              <p className="mt-0.5 text-sm font-bold">
                {botState.user?.name || 'Akun WA'}{' '}
                {botState.user?.id ? (
                  <span className="font-mono-num text-xs font-normal text-[var(--text-secondary)]">
                    ({botState.user.id.split(':')[0].split('@')[0]})
                  </span>
                ) : null}
              </p>
            </div>

            <button
              type="button"
              onClick={onLogout}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
            >
              Putuskan Sesi WA
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div>
              <label htmlFor="target-wa-phone" className="block text-xs font-semibold">
                Link Saluran WA / Nomor Tujuan (kosongkan untuk chat pribadi)
              </label>
              <input
                id="target-wa-phone"
                type="text"
                value={targetRecipient}
                onChange={(e) => onTargetRecipientChange(e.target.value)}
                placeholder="https://whatsapp.com/channel/... atau 6281234567890"
                className="font-mono-num mt-1 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-sm"
              />
              <div className="mt-1.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onTargetRecipientChange(DEFAULT_CHANNEL_URL)}
                  className="min-h-[44px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-page)]"
                >
                  Pakai Saluran Saya
                </button>
                <button
                  type="button"
                  onClick={() => onTargetRecipientChange('')}
                  className="min-h-[44px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-page)]"
                >
                  Kirim ke Chat Pribadi
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={!sticker || isSending}
              onClick={() => sticker && onSendSticker(sticker, targetRecipient, sendAudioToo)}
              className="min-h-[44px] rounded-md bg-[var(--accent-bg)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {isSending
                ? 'Mengirim ke WA...'
                : targetRecipient.includes('whatsapp.com/channel/') || targetRecipient.includes('@newsletter')
                  ? 'Kirim Stiker ke Saluran WA'
                  : 'Kirim Stiker ke Akun WA'}
            </button>
          </div>

          <div>
            <span className="block text-xs font-semibold">Format Kirim Video ke WhatsApp</span>
            <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => onSendModeChange('sound-sticker')}
                className={`min-h-[44px] rounded-md border px-3 text-left text-xs font-semibold ${
                  sendMode === 'sound-sticker'
                    ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                Stiker Suara (WebP .sa)
              </button>
              <button
                type="button"
                onClick={() => onSendModeChange('video-square')}
                className={`min-h-[44px] rounded-md border px-3 text-left text-xs font-semibold ${
                  sendMode === 'video-square'
                    ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                }`}
              >
                Video Kotak 1:1 Bersuara (MP4)
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
              Stiker Suara (WebP .sa) mengirim stiker bersuara di chat pribadi/grup (tombol speaker di pojok stiker). Untuk Saluran WA, mode Video Kotak 1:1 mengirim MP4 bersuara, sedangkan mode Stiker Suara otomatis menyertakan Voice Note pendamping agar pengikut Saluran tetap bisa memutar suaranya.
            </p>
          </div>

          {sticker?.audioBlob && (
            <label htmlFor="send-audio-with-sticker" className="flex min-h-[44px] items-center gap-2.5 text-xs font-semibold">
              <input
                id="send-audio-with-sticker"
                type="checkbox"
                checked={sendAudioToo}
                onChange={(e) => setSendAudioToo(e.target.checked)}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              Sertakan klip audio ({botState.ffmpegAvailable ? 'konversi Opus aktif di bot' : 'kirim audio pendamping'})
            </label>
          )}
        </div>
      )}
    </section>
  );
}
