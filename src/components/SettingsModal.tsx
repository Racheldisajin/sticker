import { useEffect, useState } from 'react';
import { BotStatusResponse } from '../hooks/useWhatsappBot';
import { MediaKind, StickerEditConfig, StickerPackMeta, GeneratedSticker } from '../types/sticker';
import { EditorControls } from './EditorControls';
import { PackDrawer } from './PackDrawer';
import { WhatsappConnectCard } from './WhatsappConnectCard';

interface SettingsModalProps {
  open: boolean;
  initialSection: 'edit' | 'bot' | 'pack';
  hasMedia: boolean;
  mediaKind: MediaKind;
  videoDuration: number;
  config: StickerEditConfig;
  customAudioName: string | null;
  onSelectCustomAudio: (file: File | null) => void;
  onConfigChange: (updater: (prev: StickerEditConfig) => StickerEditConfig) => void;
  onResetConfig: () => void;
  // Bot props
  generated: GeneratedSticker | null;
  botUrl: string;
  onBotUrlChange: (val: string) => void;
  botToken: string;
  onBotTokenChange: (val: string) => void;
  targetRecipient: string;
  onTargetRecipientChange: (val: string) => void;
  sendMode: 'video-square' | 'sound-sticker';
  onSendModeChange: (val: 'video-square' | 'sound-sticker') => void;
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
  // Pack props
  packStickers: GeneratedSticker[];
  packMeta: StickerPackMeta;
  onPackMetaChange: (next: StickerPackMeta) => void;
  onRemoveSticker: (id: string) => void;
  onClearPack: () => void;
  onDownloadSingle: (sticker: GeneratedSticker) => void;
  onExportPack: () => void;
  onExportAudioZip?: () => void;
  onSendPackToWa: () => void;
  onSendSoundBatchToWa?: (
    target: 'self' | 'channel',
    options?: {
      onProgress?: (done: number, total: number) => void;
      signal?: AbortSignal;
    },
  ) => Promise<{ sentCount: number; audioSentCount: number; failedCount: number }>;
  isExportingPack: boolean;
  packError: string | null;
  onClose: () => void;
}

export function SettingsModal({
  open,
  initialSection,
  hasMedia,
  mediaKind,
  videoDuration,
  config,
  customAudioName,
  onSelectCustomAudio,
  onConfigChange,
  onResetConfig,
  generated,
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
  packStickers,
  packMeta,
  onPackMetaChange,
  onRemoveSticker,
  onClearPack,
  onDownloadSingle,
  onExportPack,
  onExportAudioZip,
  onSendPackToWa,
  onSendSoundBatchToWa,
  isExportingPack,
  packError,
  onClose,
}: SettingsModalProps) {
  const [section, setSection] = useState<'edit' | 'bot' | 'pack'>(initialSection);

  useEffect(() => {
    if (open) setSection(initialSection);
  }, [open, initialSection]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
          <h2 id="settings-modal-title" className="text-base font-bold">
            Pengaturan Stiker, Bot WA &amp; Paket
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pengaturan"
            className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3.5 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
          >
            Selesai
          </button>
        </div>

        <div role="tablist" aria-label="Bagian pengaturan" className="mt-4 grid grid-cols-3 gap-2">
          <button
            type="button"
            role="tab"
            aria-selected={section === 'bot'}
            onClick={() => setSection('bot')}
            className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
              section === 'bot'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            Koneksi Bot &amp; Saluran
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'edit'}
            onClick={() => setSection('edit')}
            className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
              section === 'edit'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            Potong, Teks &amp; Bingkai
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'pack'}
            onClick={() => setSection('pack')}
            className={`min-h-[44px] rounded-md px-3 text-xs font-semibold ${
              section === 'pack'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            Paket .wastickers ({packStickers.length})
          </button>
        </div>

        {section === 'bot' && (
          <div role="tabpanel" className="-mt-4">
            <WhatsappConnectCard
              sticker={generated}
              botUrl={botUrl}
              onBotUrlChange={onBotUrlChange}
              botToken={botToken}
              onBotTokenChange={onBotTokenChange}
              targetRecipient={targetRecipient}
              onTargetRecipientChange={onTargetRecipientChange}
              sendMode={sendMode}
              onSendModeChange={onSendModeChange}
              botState={botState}
              isChecking={isChecking}
              isSending={isSending}
              isRequestingCode={isRequestingCode}
              pairingCode={pairingCode}
              connectError={connectError}
              sendNotice={sendNotice}
              onCheckStatus={onCheckStatus}
              onRequestPairingCode={onRequestPairingCode}
              onLogout={onLogout}
              onSendSticker={onSendSticker}
            />
          </div>
        )}

        {section === 'edit' && (
          <div role="tabpanel">
            {!hasMedia ? (
              <div className="mt-4 rounded-md border border-dashed border-[var(--border-hairline)] p-6 text-center text-xs text-[var(--text-secondary)]">
                Pilih video atau gambar terlebih dahulu untuk mengatur potongan, bingkai, hapus latar, atau teks stiker.
              </div>
            ) : (
              <EditorControls
                mediaKind={mediaKind}
                videoDuration={videoDuration}
                config={config}
                customAudioName={customAudioName}
                onSelectCustomAudio={onSelectCustomAudio}
                onChange={onConfigChange}
                onReset={onResetConfig}
              />
            )}
          </div>
        )}

        {section === 'pack' && (
          <div role="tabpanel" className="-mt-4">
            <PackDrawer
              stickers={packStickers}
              meta={packMeta}
              onMetaChange={onPackMetaChange}
              onRemoveSticker={onRemoveSticker}
              onClearPack={onClearPack}
              onDownloadSingle={onDownloadSingle}
              onExportPack={onExportPack}
              onExportAudioZip={onExportAudioZip}
              isExportingPack={isExportingPack}
              packError={packError}
              botConnected={botState?.status === 'connected'}
              isSendingPack={isSending}
              onSendPackToWa={onSendPackToWa}
              onSendSoundBatchToWa={onSendSoundBatchToWa}
              sendPackNotice={sendNotice}
            />
          </div>
        )}
      </div>
    </div>
  );
}
