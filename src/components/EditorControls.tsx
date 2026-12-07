import { ChangeEvent, useState } from 'react';
import {
  BgRemovalMode,
  FitMode,
  MediaKind,
  StickerEditConfig,
  StickerShape,
  WA_MAX_VIDEO_SECONDS,
} from '../types/sticker';

interface EditorControlsProps {
  mediaKind: MediaKind;
  videoDuration: number;
  config: StickerEditConfig;
  customAudioName: string | null;
  onSelectCustomAudio: (file: File | null) => void;
  onChange: (updater: (prev: StickerEditConfig) => StickerEditConfig) => void;
  onReset: () => void;
}

type TabKey = 'frame' | 'text' | 'audio' | 'video';

const SHAPE_OPTIONS: { value: StickerShape; label: string }[] = [
  { value: 'none', label: 'Asli' },
  { value: 'rounded', label: 'Tumpul' },
  { value: 'squircle', label: 'Squircle' },
  { value: 'circle', label: 'Bulat' },
];

const BG_OPTIONS: { value: BgRemovalMode; label: string }[] = [
  { value: 'none', label: 'Asli' },
  { value: 'edge-flood', label: 'Hapus Tepi' },
  { value: 'color-key', label: 'Pilih Warna' },
];

export function EditorControls({
  mediaKind,
  videoDuration,
  config,
  customAudioName,
  onSelectCustomAudio,
  onChange,
  onReset,
}: EditorControlsProps) {
  const [activeTab, setActiveTab] = useState<TabKey>(mediaKind === 'video' ? 'video' : 'frame');

  const safeTab: TabKey = mediaKind === 'image' && activeTab === 'video' ? 'frame' : activeTab;

  const setField = <K extends keyof StickerEditConfig>(key: K, value: StickerEditConfig[K]) => {
    onChange((prev) => ({ ...prev, [key]: value }));
  };

  const handleAudioFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    onSelectCustomAudio(file);
    e.target.value = '';
  };

  const maxTrimEnd = Math.max(0.5, videoDuration || WA_MAX_VIDEO_SECONDS);

  return (
    <div className="mt-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <div role="tablist" aria-label="Kategori pengaturan stiker" className="flex flex-wrap gap-1.5">
          {mediaKind === 'video' && (
            <button
              type="button"
              role="tab"
              aria-selected={safeTab === 'video'}
              onClick={() => setActiveTab('video')}
              className={`min-h-[44px] rounded-md px-3.5 text-sm font-semibold transition-colors ${
                safeTab === 'video'
                  ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:opacity-90'
              }`}
            >
              Potong MP4
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={safeTab === 'frame'}
            onClick={() => setActiveTab('frame')}
            className={`min-h-[44px] rounded-md px-3.5 text-sm font-semibold transition-colors ${
              safeTab === 'frame'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:opacity-90'
            }`}
          >
            Bingkai & Latar
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={safeTab === 'text'}
            onClick={() => setActiveTab('text')}
            className={`min-h-[44px] rounded-md px-3.5 text-sm font-semibold transition-colors ${
              safeTab === 'text'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:opacity-90'
            }`}
          >
            Teks Stiker
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={safeTab === 'audio'}
            onClick={() => setActiveTab('audio')}
            className={`min-h-[44px] rounded-md px-3.5 text-sm font-semibold transition-colors ${
              safeTab === 'audio'
                ? 'bg-[var(--accent-bg)] text-[var(--accent-fg)]'
                : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:opacity-90'
            }`}
          >
            Suara Klip
          </button>
        </div>

        <button
          type="button"
          onClick={onReset}
          className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          Reset Pengaturan
        </button>
      </div>

      {safeTab === 'video' && mediaKind === 'video' && (
        <div role="tabpanel" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="trim-start">Mulai (detik)</label>
                <span className="font-mono-num">{config.trimStart.toFixed(1)}s</span>
              </div>
              <input
                id="trim-start"
                type="range"
                min={0}
                max={Math.max(0, config.trimEnd - 0.5)}
                step={0.1}
                value={config.trimStart}
                onChange={(e) => setField('trimStart', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="trim-end">Selesai (detik)</label>
                <span className="font-mono-num">{config.trimEnd.toFixed(1)}s</span>
              </div>
              <input
                id="trim-end"
                type="range"
                min={Math.min(maxTrimEnd, config.trimStart + 0.5)}
                max={Math.min(maxTrimEnd, config.trimStart + WA_MAX_VIDEO_SECONDS)}
                step={0.1}
                value={config.trimEnd}
                onChange={(e) => setField('trimEnd', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="video-fps" className="block text-xs font-semibold">
                Kehalusan (FPS)
              </label>
              <select
                id="video-fps"
                value={config.fps}
                onChange={(e) => setField('fps', Number(e.target.value))}
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
              >
                <option value={8}>8 FPS (ukuran paling hemat)</option>
                <option value={10}>10 FPS (seimbang)</option>
                <option value={12}>12 FPS (standar halus)</option>
                <option value={15}>15 FPS (ekstra halus)</option>
              </select>
            </div>

            <div>
              <label htmlFor="video-speed" className="block text-xs font-semibold">
                Kecepatan Putar
              </label>
              <select
                id="video-speed"
                value={config.speed}
                onChange={(e) => setField('speed', Number(e.target.value))}
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
              >
                <option value={0.75}>0.75x (lebih lambat)</option>
                <option value={1}>1x (normal)</option>
                <option value={1.5}>1.5x (cepat)</option>
                <option value={2}>2x (2 kali lipat)</option>
              </select>
            </div>
          </div>

          <p className="text-xs text-[var(--text-secondary)]">
            Durasi terpilih:{' '}
            <span className="font-mono-num font-semibold text-[var(--text-primary)]">
              {Math.max(0.5, config.trimEnd - config.trimStart).toFixed(1)} detik
            </span>{' '}
            (maksimal {WA_MAX_VIDEO_SECONDS} detik, hasil WebP otomatis di bawah 500 KB).
          </p>
        </div>
      )}

      {safeTab === 'frame' && (
        <div role="tabpanel" className="mt-4 space-y-5">
          <div>
            <span className="block text-xs font-semibold">Bentuk Potongan</span>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SHAPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setField('shape', opt.value)}
                  className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold transition-colors ${
                    config.shape === opt.value
                      ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="block text-xs font-semibold">Mode Isi Kanvas</span>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(
                  [
                    { value: 'contain', label: 'Muat Penuh' },
                    { value: 'cover', label: 'Isi Penuh' },
                  ] as { value: FitMode; label: string }[]
                ).map((mode) => (
                  <button
                    key={mode.value}
                    type="button"
                    onClick={() => setField('fitMode', mode.value)}
                    className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${
                      config.fitMode === mode.value
                        ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="zoom-range">Zoom</label>
                <span className="font-mono-num">{config.zoom.toFixed(2)}x</span>
              </div>
              <input
                id="zoom-range"
                type="range"
                min={0.6}
                max={2.4}
                step={0.05}
                value={config.zoom}
                onChange={(e) => setField('zoom', Number(e.target.value))}
                className="mt-3 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="offset-x">Geser Horizontal</label>
                <span className="font-mono-num">{Math.round(config.offsetX * 100)}%</span>
              </div>
              <input
                id="offset-x"
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={config.offsetX}
                onChange={(e) => setField('offsetX', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="offset-y">Geser Vertikal</label>
                <span className="font-mono-num">{Math.round(config.offsetY * 100)}%</span>
              </div>
              <input
                id="offset-y"
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={config.offsetY}
                onChange={(e) => setField('offsetY', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="padding-range">Jarak Tepi</label>
                <span className="font-mono-num">{config.padding} px</span>
              </div>
              <input
                id="padding-range"
                type="range"
                min={0}
                max={64}
                step={2}
                value={config.padding}
                onChange={(e) => setField('padding', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>
          </div>

          {/* Background Removal */}
          <div className="border-t border-[var(--border-hairline)] pt-4">
            <span className="block text-xs font-semibold">Hapus Latar Belakang Polos</span>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {BG_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setField('bgRemovalMode', opt.value)}
                  className={`min-h-[44px] rounded-md border px-2 text-xs font-semibold ${
                    config.bgRemovalMode === opt.value
                      ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-page)] text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {config.bgRemovalMode !== 'none' && (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {config.bgRemovalMode === 'color-key' && (
                  <div className="flex items-center gap-3">
                    <label htmlFor="bg-key-color" className="text-xs font-semibold">
                      Warna Latar
                    </label>
                    <input
                      id="bg-key-color"
                      type="color"
                      value={config.bgKeyColor}
                      onChange={(e) => setField('bgKeyColor', e.target.value)}
                      className="h-11 w-14 rounded border border-[var(--border-hairline)] bg-transparent p-1"
                    />
                  </div>
                )}

                <div>
                  <div className="flex justify-between text-xs font-semibold">
                    <label htmlFor="bg-tolerance">Toleransi Warna</label>
                    <span className="font-mono-num">{config.bgTolerance}</span>
                  </div>
                  <input
                    id="bg-tolerance"
                    type="range"
                    min={4}
                    max={80}
                    step={2}
                    value={config.bgTolerance}
                    onChange={(e) => setField('bgTolerance', Number(e.target.value))}
                    className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Die-Cut Outline Border */}
          <div className="border-t border-[var(--border-hairline)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label htmlFor="border-toggle" className="flex items-center gap-2.5 text-xs font-semibold">
                <input
                  id="border-toggle"
                  type="checkbox"
                  checked={config.borderEnabled}
                  onChange={(e) => setField('borderEnabled', e.target.checked)}
                  className="h-5 w-5 accent-[var(--accent-bg)]"
                />
                Garis Tepi Stiker (Die-Cut)
              </label>

              {config.borderEnabled && (
                <div className="flex items-center gap-3">
                  <label htmlFor="border-color" className="text-xs font-medium">
                    Warna
                  </label>
                  <input
                    id="border-color"
                    type="color"
                    value={config.borderColor}
                    onChange={(e) => setField('borderColor', e.target.value)}
                    className="h-11 w-12 rounded border border-[var(--border-hairline)] bg-transparent p-1"
                  />
                </div>
              )}
            </div>

            {config.borderEnabled && (
              <div className="mt-3">
                <div className="flex justify-between text-xs font-semibold">
                  <label htmlFor="border-width">Ketebalan Garis</label>
                  <span className="font-mono-num">{config.borderWidth} px</span>
                </div>
                <input
                  id="border-width"
                  type="range"
                  min={4}
                  max={24}
                  step={1}
                  value={config.borderWidth}
                  onChange={(e) => setField('borderWidth', Number(e.target.value))}
                  className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {safeTab === 'text' && (
        <div role="tabpanel" className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="top-text" className="block text-xs font-semibold">
                Teks Atas
              </label>
              <input
                id="top-text"
                type="text"
                maxLength={40}
                value={config.topText}
                onChange={(e) => setField('topText', e.target.value)}
                placeholder="Misal: SIAP BOS"
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="bottom-text" className="block text-xs font-semibold">
                Teks Bawah
              </label>
              <input
                id="bottom-text"
                type="text"
                maxLength={40}
                value={config.bottomText}
                onChange={(e) => setField('bottomText', e.target.value)}
                placeholder="Misal: OTW SEKARANG"
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <div className="flex justify-between text-xs font-semibold">
                <label htmlFor="text-size">Ukuran Huruf</label>
                <span className="font-mono-num">{config.textSize} px</span>
              </div>
              <input
                id="text-size"
                type="range"
                min={24}
                max={68}
                step={2}
                value={config.textSize}
                onChange={(e) => setField('textSize', Number(e.target.value))}
                className="mt-2 h-6 w-full accent-[var(--accent-bg)]"
              />
            </div>

            <div className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] px-3 py-2">
              <label htmlFor="text-color" className="text-xs font-semibold">
                Warna Teks
              </label>
              <input
                id="text-color"
                type="color"
                value={config.textColor}
                onChange={(e) => setField('textColor', e.target.value)}
                className="h-11 w-12 rounded border border-[var(--border-hairline)] bg-transparent p-1"
              />
            </div>

            <div className="flex items-center justify-between rounded-md border border-[var(--border-hairline)] px-3 py-2">
              <label htmlFor="text-stroke-color" className="text-xs font-semibold">
                Garis Luar Teks
              </label>
              <input
                id="text-stroke-color"
                type="color"
                value={config.textStrokeColor}
                onChange={(e) => setField('textStrokeColor', e.target.value)}
                className="h-11 w-12 rounded border border-[var(--border-hairline)] bg-transparent p-1"
              />
            </div>
          </div>
        </div>
      )}

      {safeTab === 'audio' && (
        <div role="tabpanel" className="mt-4 space-y-4">
          <div className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 text-xs text-[var(--text-secondary)]">
            Saat Anda klik Generate Stiker, aplikasi mengekstrak klip suara dari MP4 (atau file audio tambahan di bawah) agar bisa diputar di pratinjau chat web, diunduh sebagai .wav, dan dikirim ke akun WhatsApp Anda lewat Bot WA pendamping.
          </div>

          {mediaKind === 'video' && (
            <label htmlFor="include-audio-toggle" className="flex min-h-[44px] items-center gap-2.5 text-sm font-semibold">
              <input
                id="include-audio-toggle"
                type="checkbox"
                checked={config.includeAudio}
                onChange={(e) => setField('includeAudio', e.target.checked)}
                className="h-5 w-5 accent-[var(--accent-bg)]"
              />
              Ekstrak suara asli dari potongan video MP4
            </label>
          )}

          <div>
            <label htmlFor="custom-audio-input" className="block text-xs font-semibold">
              {mediaKind === 'video'
                ? 'Ganti dengan File Audio Lain (Opsional)'
                : 'Tambahkan File Audio ke Stiker Foto (Opsional)'}
            </label>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                id="custom-audio-input"
                type="file"
                accept="audio/*,.mp3,.wav,.ogg,.m4a"
                onChange={handleAudioFileChange}
                className="block w-full max-w-xs text-xs text-[var(--text-secondary)] file:mr-3 file:min-h-[44px] file:cursor-pointer file:rounded-md file:border file:border-[var(--border-hairline)] file:bg-[var(--bg-page)] file:px-3.5 file:text-xs file:font-semibold file:text-[var(--text-primary)]"
              />
              {customAudioName && (
                <button
                  type="button"
                  onClick={() => onSelectCustomAudio(null)}
                  className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                >
                  Hapus ({customAudioName})
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
