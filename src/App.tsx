import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AddToWaModal } from './components/AddToWaModal';
import { EditorControls } from './components/EditorControls';
import { GuideModal } from './components/GuideModal';
import { PackDrawer } from './components/PackDrawer';
import { WhatsappConnectCard } from './components/WhatsappConnectCard';
import { WhatsappPreview } from './components/WhatsappPreview';
import { useWhatsappBot } from './hooks/useWhatsappBot';
import { extractAudioClipFromMedia } from './lib/audioExtractor';
import {
  AnimatedExportProgress,
  generateStaticStickerWebp,
  renderStickerFrame,
} from './lib/canvasRenderer';
import { createSamplePhotoFile, createSampleVideoFile } from './lib/sampleGenerator';
import { exportStickerVideo } from './lib/videoExporter';
import { buildWaMeUrl } from './lib/waLinks';
import { buildWastickersArchive } from './lib/wastickersPacker';
import {
  DEFAULT_EDIT_CONFIG,
  GeneratedSticker,
  MediaKind,
  StickerEditConfig,
  StickerPackMeta,
  WA_MAX_PACK_STICKERS,
  WA_MAX_VIDEO_SECONDS,
  WA_STATIC_MAX_BYTES,
  WA_STICKER_SIZE,
} from './types/sticker';

interface LoadedMedia {
  kind: MediaKind;
  name: string;
  file: File;
  objectUrl: string;
  imageEl?: HTMLImageElement;
  videoEl?: HTMLVideoElement;
  durationSec?: number;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function revokeStickerUrls(sticker: GeneratedSticker | null): void {
  if (!sticker) return;
  URL.revokeObjectURL(sticker.previewUrl);
  if (sticker.audioPreviewUrl) URL.revokeObjectURL(sticker.audioPreviewUrl);
}

export function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('stikerwa_theme') === 'dark';
  });

  const [loadedMedia, setLoadedMedia] = useState<LoadedMedia | null>(null);
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [config, setConfig] = useState<StickerEditConfig>(DEFAULT_EDIT_CONFIG);
  const [isPlayingPreview, setIsPlayingPreview] = useState(true);
  const [previewSoundOn, setPreviewSoundOn] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<AnimatedExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const [generated, setGenerated] = useState<GeneratedSticker | null>(null);
  const [packStickers, setPackStickers] = useState<GeneratedSticker[]>([]);
  const [packMeta, setPackMeta] = useState<StickerPackMeta>({
    title: 'Stiker Harian WA',
    author: 'StikerWA',
  });
  const [isExportingPack, setIsExportingPack] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [addToWaOpen, setAddToWaOpen] = useState(false);
  const [myWaPhone, setMyWaPhone] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('stikerwa_my_phone') || '';
  });

  useEffect(() => {
    window.localStorage.setItem('stikerwa_my_phone', myWaPhone);
  }, [myWaPhone]);

  const bot = useWhatsappBot();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      window.localStorage.setItem('stikerwa_theme', 'dark');
    } else {
      root.classList.remove('dark');
      window.localStorage.setItem('stikerwa_theme', 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    return () => {
      if (loadedMedia) URL.revokeObjectURL(loadedMedia.objectUrl);
    };
  }, [loadedMedia]);

  useEffect(() => {
    if (loadedMedia?.videoEl) {
      loadedMedia.videoEl.muted = !previewSoundOn;
    }
  }, [loadedMedia, previewSoundOn]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !loadedMedia) return;

    if (loadedMedia.kind === 'image' && loadedMedia.imageEl) {
      renderStickerFrame(canvas, loadedMedia.imageEl, config, WA_STICKER_SIZE);
      return;
    }

    const video = loadedMedia.videoEl;
    if (!video) return;

    let rafId = 0;
    let active = true;

    video.playbackRate = config.speed;
    video.muted = !previewSoundOn;

    const tick = () => {
      if (!active) return;
      if (video.currentTime < config.trimStart || video.currentTime > config.trimEnd) {
        video.currentTime = config.trimStart;
      }
      if (video.readyState >= 2) {
        renderStickerFrame(canvas, video, config, WA_STICKER_SIZE);
      }
      if (isPlayingPreview && !isGenerating) {
        rafId = requestAnimationFrame(tick);
      }
    };

    if (isPlayingPreview && !isGenerating) {
      video.play().catch(() => {
        if (!video.muted) {
          video.muted = true;
          setPreviewSoundOn(false);
          video.play().catch(() => {});
        }
      });
      rafId = requestAnimationFrame(tick);
    } else {
      video.pause();
      if (video.readyState >= 2) {
        renderStickerFrame(canvas, video, config, WA_STICKER_SIZE);
      }
    }

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
    };
  }, [loadedMedia, config, isPlayingPreview, isGenerating, previewSoundOn]);

  const loadFile = useCallback(async (file: File) => {
    setErrorMsg(null);
    setShareNotice(null);

    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);

    if (!isVideo && !isImage) {
      setErrorMsg('Format file tidak didukung. Pilih foto (JPG, PNG, WebP) atau video (MP4, WebM, MOV).');
      return;
    }

    const objectUrl = URL.createObjectURL(file);

    try {
      if (isImage) {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('File gambar tidak dapat dibuka atau rusak.'));
          el.src = objectUrl;
        });

        setLoadedMedia({
          kind: 'image',
          name: file.name,
          file,
          objectUrl,
          imageEl: img,
        });
        setConfig(DEFAULT_EDIT_CONFIG);
        setGenerated(null);
      } else {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.loop = true;
        video.preload = 'auto';

        await new Promise<void>((resolve, reject) => {
          video.onloadeddata = () => resolve();
          video.onerror = () =>
            reject(new Error('File video MP4/WebM gagal dimuat. Pastikan codec standar (H.264/VP8/VP9).'));
          video.src = objectUrl;
        });

        const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
        const initialEnd = Math.min(rawDuration, 4, WA_MAX_VIDEO_SECONDS);

        setLoadedMedia({
          kind: 'video',
          name: file.name,
          file,
          objectUrl,
          videoEl: video,
          durationSec: rawDuration,
        });
        setConfig({
          ...DEFAULT_EDIT_CONFIG,
          trimStart: 0,
          trimEnd: Number(initialEnd.toFixed(1)),
        });
        setIsPlayingPreview(true);
        setGenerated(null);
      }
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat media.');
    }
  }, []);

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void loadFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  };

  const handleLoadSamplePhoto = async () => {
    try {
      const file = await createSamplePhotoFile();
      await loadFile(file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat foto contoh.');
    }
  };

  const handleLoadSampleVideo = async () => {
    try {
      setErrorMsg(null);
      setProgress({
        phase: 'sampling',
        current: 1,
        total: 1,
        message: 'Menyiapkan video animasi contoh...',
      });
      const file = await createSampleVideoFile();
      await loadFile(file);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat video contoh.');
    } finally {
      setProgress(null);
    }
  };

  const handleGenerate = async () => {
    if (!loadedMedia) return;
    setErrorMsg(null);
    setShareNotice(null);
    bot.clearSendNotice();
    setIsGenerating(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      let audioBlob: Blob | undefined;
      let audioPreviewUrl: string | undefined;
      let audioSizeBytes: number | undefined;
      let audioDurationMs: number | undefined;

      const audioSourceFile =
        customAudioFile ??
        (loadedMedia.kind === 'video' && config.includeAudio ? loadedMedia.file : null);

      if (audioSourceFile) {
        setProgress({
          phase: 'sampling',
          current: 1,
          total: 2,
          message: 'Mengekstrak klip audio...',
        });
        const audioStart = customAudioFile ? 0 : config.trimStart;
        const audioEnd = customAudioFile ? WA_MAX_VIDEO_SECONDS : config.trimEnd;
        const audioSpeed = customAudioFile ? 1 : config.speed;

        const extracted = await extractAudioClipFromMedia(
          audioSourceFile,
          audioStart,
          audioEnd,
          audioSpeed,
          controller.signal,
        );
        if (extracted?.hasAudio) {
          audioBlob = extracted.blob;
          audioPreviewUrl = URL.createObjectURL(extracted.blob);
          audioSizeBytes = extracted.blob.size;
          audioDurationMs = extracted.durationMs;
        }
      }

      if (loadedMedia.kind === 'image' && loadedMedia.imageEl) {
        const { blob, qualityUsed } = await generateStaticStickerWebp(
          loadedMedia.imageEl,
          config,
        );
        const previewUrl = URL.createObjectURL(blob);
        setGenerated((prev) => {
          if (prev && !packStickers.some((s) => s.id === prev.id)) {
            revokeStickerUrls(prev);
          }
          return {
            id: crypto.randomUUID(),
            kind: 'image',
            name: loadedMedia.name.replace(/\.[^.]+$/, '') + '.webp',
            blob,
            previewUrl,
            sizeBytes: blob.size,
            maxBytes: WA_STATIC_MAX_BYTES,
            mimeType: 'image/webp',
            fileExtension: 'webp',
            width: WA_STICKER_SIZE,
            height: WA_STICKER_SIZE,
            qualityUsed,
            audioBlob,
            audioPreviewUrl,
            audioSizeBytes,
            audioDurationMs,
            createdAt: Date.now(),
          };
        });
      } else if (loadedMedia.kind === 'video' && loadedMedia.videoEl) {
        loadedMedia.videoEl.pause();
        const result = await exportStickerVideo(
          loadedMedia.videoEl,
          config,
          audioBlob ?? null,
          (elapsed, total) => {
            setProgress({
              phase: 'encoding',
              current: Math.round(elapsed * 10),
              total: Math.max(1, Math.round(total * 10)),
              message: `Membuat stiker video (${elapsed.toFixed(1)}s / ${total.toFixed(1)}s)...`,
            });
          },
          controller.signal,
        );
        const previewUrl = URL.createObjectURL(result.blob);
        setGenerated((prev) => {
          if (prev && !packStickers.some((s) => s.id === prev.id)) {
            revokeStickerUrls(prev);
          }
          return {
            id: crypto.randomUUID(),
            kind: 'video',
            name: `${loadedMedia.name.replace(/\.[^.]+$/, '')}-stiker.${result.extension}`,
            blob: result.blob,
            previewUrl,
            sizeBytes: result.blob.size,
            mimeType: result.mimeType,
            fileExtension: result.extension,
            width: WA_STICKER_SIZE,
            height: WA_STICKER_SIZE,
            durationMs: result.durationMs,
            qualityUsed: 1,
            thumbnailBase64: result.thumbnailBase64,
            audioBlob,
            audioPreviewUrl,
            audioSizeBytes,
            audioDurationMs,
            sourceMediaFile: config.includeAudio ? loadedMedia.file : undefined,
            trimStart: config.trimStart,
            trimEnd: config.trimEnd,
            speed: config.speed,
            createdAt: Date.now(),
          };
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Proses pembuatan stiker dibatalkan.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat file WebP.');
      }
    } finally {
      setIsGenerating(false);
      setProgress(null);
      abortControllerRef.current = null;
    }
  };

  const handleCancelGenerate = () => {
    abortControllerRef.current?.abort();
  };

  const handleDownloadSticker = (sticker: GeneratedSticker) => {
    triggerDownload(sticker.blob, sticker.name);
  };

  const handleDownloadAudio = (sticker: GeneratedSticker) => {
    if (!sticker.audioBlob) return;
    const wavName = sticker.name.replace(/\.webp$/i, '') + '-suara.wav';
    triggerDownload(sticker.audioBlob, wavName);
  };

  const handleShareToWa = async (sticker: GeneratedSticker) => {
    setShareNotice(null);
    const file = new File([sticker.blob], sticker.name, { type: sticker.mimeType });
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
    };

    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({
          files: [file],
          title: 'Stiker WhatsApp',
        });
        setShareNotice('Dialog berbagi terbuka. Pilih WhatsApp atau Sticker Maker.');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setShareNotice('Berbagi dibatalkan atau tidak diizinkan browser. Gunakan tombol Unduh.');
      }
    } else {
      triggerDownload(sticker.blob, sticker.name);
      setShareNotice(
        `Browser desktop tidak mendukung Share file langsung. File ${sticker.name} telah diunduh agar bisa dikirim di WhatsApp Web.`,
      );
    }
  };

  const handleAddToPack = (sticker: GeneratedSticker) => {
    setPackError(null);
    setPackStickers((prev) => {
      if (prev.length >= WA_MAX_PACK_STICKERS) return prev;
      if (prev.some((item) => item.id === sticker.id)) return prev;
      return [...prev, sticker];
    });
  };

  const handleRemoveFromPack = (id: string) => {
    setPackStickers((prev) => prev.filter((s) => s.id !== id));
  };

  const handleClearPack = () => {
    setPackStickers([]);
    setPackError(null);
  };

  const handleExportPack = async () => {
    setPackError(null);
    setIsExportingPack(true);
    try {
      const { blob, filename } = await buildWastickersArchive(packStickers, packMeta);
      triggerDownload(blob, filename);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Gagal mengekspor paket .wastickers.');
    } finally {
      setIsExportingPack(false);
    }
  };

  const handlePrimaryAddToWa = (sticker: GeneratedSticker) => {
    if (bot.isConnected) {
      void bot.sendStickerToWa(sticker, bot.targetRecipient || 'self', true);
    } else {
      setAddToWaOpen(true);
    }
  };

  const handleOpenWaMe = (sticker: GeneratedSticker, phoneInput: string) => {
    triggerDownload(sticker.blob, sticker.name);
    const waMeUrl = buildWaMeUrl(phoneInput);
    window.open(waMeUrl, '_blank', 'noopener,noreferrer');
    setShareNotice(
      sticker.fileExtension === 'webp'
        ? `File ${sticker.name} telah diunduh dan ${waMeUrl} dibuka. Di WhatsApp Web/Desktop, klik ikon Stiker > Buat (+) lalu pilih file tersebut.`
        : `Video stiker ${sticker.name} telah diunduh dan ${waMeUrl} dibuka. Di WhatsApp HP, buka menu Stiker > Buat (+) lalu pilih video tersebut agar suaranya tetap ada.`,
    );
  };

  const isCurrentInPack = generated
    ? packStickers.some((item) => item.id === generated.id)
    : false;

  return (
    <div className="min-h-screen bg-[var(--bg-page)] text-[var(--text-primary)]">
      {/* Compact Header */}
      <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <svg
              width="28"
              height="28"
              viewBox="0 0 28 28"
              fill="none"
              aria-hidden="true"
              className="shrink-0"
            >
              <path
                d="M4 6C4 4.89543 4.89543 4 6 4H22C23.1046 4 24 4.89543 24 6V17L17 24H6C4.89543 24 4 23.1046 4 22V6Z"
                fill="var(--accent-bg)"
              />
              <path d="M17 24V18C17 17.4477 17.4477 17 18 17H24L17 24Z" fill="#042f2e" fillOpacity="0.35" />
            </svg>
            <span className="text-lg font-bold tracking-tight">StikerWA</span>
          </div>

          <nav aria-label="Menu utama" className="flex flex-wrap items-center gap-2">
            <a
              href="#koneksi-wa"
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-md border px-3 text-xs font-semibold ${
                bot.isConnected
                  ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                  : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  bot.isConnected ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
              />
              {bot.isConnected ? 'WA: Terhubung' : 'Hubungkan WA'}
            </a>
            <a
              href="#paket-stiker"
              className="inline-flex min-h-[44px] items-center rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              Paket ({packStickers.length})
            </a>
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              Panduan Simpan ke WA
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Aktifkan tema terang' : 'Aktifkan tema gelap'}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              {darkMode ? 'Tema Terang' : 'Tema Gelap'}
            </button>
          </nav>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        <div className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Generator Stiker Foto & MP4 WhatsApp
            </h1>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Unggah foto (jadi .webp) atau video MP4 (tetap MP4 bersuara), atur potongan dan teks, lalu klik Tambahkan ke WA.
            </p>
          </div>
          {loadedMedia && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 text-sm font-semibold hover:bg-[var(--bg-subtle)]"
            >
              Ganti Foto / Video
            </button>
          )}
        </div>

        <input
          ref={fileInputRef}
          id="media-upload"
          type="file"
          accept="image/*,video/mp4,video/webm,video/quicktime"
          onChange={handleFileInput}
          className="sr-only"
        />

        {errorMsg && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between gap-3 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/60 dark:text-red-200"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="min-h-[44px] shrink-0 rounded px-2.5 text-xs font-semibold underline"
            >
              Tutup
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_390px]">
          {/* Left Column: Focal Canvas & Controls */}
          <div>
            {!loadedMedia ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex min-h-[360px] flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors ${
                  isDragging
                    ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)]/30'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                }`}
              >
                <p className="text-base font-bold">
                  Tarik foto atau video MP4 ke sini
                </p>
                <p className="mt-1 max-w-md text-sm text-[var(--text-secondary)]">
                  Mendukung JPG, PNG, WebP, GIF, serta video MP4, WebM, dan MOV bersuara. Semua diproses lokal di perangkat Anda.
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <label
                    htmlFor="media-upload"
                    className="inline-flex min-h-[44px] items-center rounded-md bg-[var(--accent-bg)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    Pilih File dari Perangkat
                  </label>
                  <button
                    type="button"
                    onClick={handleLoadSamplePhoto}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 text-sm font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Coba Foto Contoh
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSampleVideo}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] bg-[var(--bg-page)] px-4 text-sm font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Coba Video Contoh
                  </button>
                </div>
              </div>
            ) : (
              <div>
                {/* Focal 512x512 Canvas Card */}
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="block truncate text-sm font-bold">
                        {loadedMedia.name}
                      </span>
                      <span className="font-mono-num text-xs text-[var(--text-secondary)]">
                        {loadedMedia.kind === 'video' ? 'Stiker Video MP4 (Bersuara)' : 'Stiker Foto WebP'} - 512x512 px
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {loadedMedia.kind === 'video' && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !previewSoundOn;
                              setPreviewSoundOn(next);
                              const vid = loadedMedia.videoEl;
                              if (vid) {
                                vid.muted = !next;
                                vid.volume = 1;
                                if (next && isPlayingPreview) {
                                  void vid.play().catch(() => {});
                                }
                              }
                            }}
                            className={`min-h-[44px] rounded-md border px-3 text-xs font-semibold ${
                              previewSoundOn
                                ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                                : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            {previewSoundOn ? 'Suara: Aktif' : 'Aktifkan Suara'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const nextPlay = !isPlayingPreview;
                              setIsPlayingPreview(nextPlay);
                              const vid = loadedMedia.videoEl;
                              if (vid) {
                                if (nextPlay) {
                                  vid.muted = !previewSoundOn;
                                  void vid.play().catch(() => {});
                                } else {
                                  vid.pause();
                                }
                              }
                            }}
                            className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                          >
                            {isPlayingPreview ? 'Jeda' : 'Putar'}
                          </button>
                        </>
                      )}
                      {isGenerating ? (
                        <button
                          type="button"
                          onClick={handleCancelGenerate}
                          className="min-h-[44px] rounded-md border border-red-400 px-4 text-sm font-semibold text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-950/40"
                        >
                          Batal
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleGenerate}
                          className="min-h-[44px] rounded-md bg-[var(--accent-bg)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
                        >
                          {loadedMedia.kind === 'video'
                            ? 'Buat Stiker MP4 (Bersuara)'
                            : 'Buat Stiker Foto (.webp)'}
                        </button>
                      )}
                    </div>
                  </div>

                  {progress && (
                    <div
                      role="status"
                      className="mb-3 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
                    >
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>{progress.message}</span>
                        <span className="font-mono-num">
                          {progress.current}/{progress.total}
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-300 dark:bg-slate-700">
                        <div
                          className="h-full bg-[var(--accent-bg)] transition-all"
                          style={{
                            width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <div className="sticker-checkerboard mx-auto aspect-square w-full max-w-[380px] overflow-hidden rounded-md border border-[var(--border-hairline)]">
                    <canvas
                      ref={canvasRef}
                      width={WA_STICKER_SIZE}
                      height={WA_STICKER_SIZE}
                      aria-label="Kanvas pratinjau stiker 512 kali 512 piksel"
                      className="h-full w-full object-contain"
                    />
                  </div>
                </div>

                {/* Editor Tabs & Controls */}
                <EditorControls
                  mediaKind={loadedMedia.kind}
                  videoDuration={loadedMedia.durationSec ?? 4}
                  config={config}
                  customAudioName={customAudioFile?.name ?? null}
                  onSelectCustomAudio={setCustomAudioFile}
                  onChange={setConfig}
                  onReset={() => {
                    setCustomAudioFile(null);
                    setConfig((prev) => ({
                      ...DEFAULT_EDIT_CONFIG,
                      trimStart: 0,
                      trimEnd:
                        loadedMedia.kind === 'video'
                          ? Number(
                              Math.min(
                                loadedMedia.durationSec ?? 4,
                                4,
                                WA_MAX_VIDEO_SECONDS,
                              ).toFixed(1),
                            )
                          : prev.trimEnd,
                    }));
                  }}
                />
              </div>
            )}
          </div>

          {/* Right Column: WA Preview & Save Actions */}
          <WhatsappPreview
            sticker={generated}
            packCount={packStickers.length}
            isInPack={isCurrentInPack}
            isBotConnected={bot.isConnected}
            botUserName={bot.botState?.user?.name}
            isSendingToWa={bot.isSending}
            waSendNotice={bot.sendNotice}
            shareNotice={shareNotice}
            onPrimaryAddToWa={handlePrimaryAddToWa}
            onOpenWaMeDirect={(sticker) => handleOpenWaMe(sticker, myWaPhone)}
            onDownload={handleDownloadSticker}
            onDownloadAudio={handleDownloadAudio}
            onShareToWa={handleShareToWa}
            onAddToPack={handleAddToPack}
            onOpenGuide={() => setGuideOpen(true)}
          />
        </div>

        {/* Connect to Own WhatsApp Account Section */}
        <WhatsappConnectCard
          sticker={generated}
          botUrl={bot.botUrl}
          onBotUrlChange={bot.setBotUrl}
          botToken={bot.botToken}
          onBotTokenChange={bot.setBotToken}
          targetRecipient={bot.targetRecipient}
          onTargetRecipientChange={bot.setTargetRecipient}
          sendMode={bot.sendMode}
          onSendModeChange={bot.setSendMode}
          botState={bot.botState}
          isChecking={bot.isChecking}
          isSending={bot.isSending}
          isRequestingCode={bot.isRequestingCode}
          pairingCode={bot.pairingCode}
          connectError={bot.connectError}
          sendNotice={bot.sendNotice}
          onCheckStatus={() => void bot.checkStatus(false)}
          onRequestPairingCode={(phone) => void bot.requestPairingCode(phone)}
          onLogout={() => void bot.logout()}
          onSendSticker={(sticker, phone, withAudio) =>
            void bot.sendStickerToWa(sticker, phone, withAudio)
          }
        />

        {/* Sticker Pack Section */}
        <PackDrawer
          stickers={packStickers}
          meta={packMeta}
          onMetaChange={setPackMeta}
          onRemoveSticker={handleRemoveFromPack}
          onClearPack={handleClearPack}
          onDownloadSingle={handleDownloadSticker}
          onExportPack={handleExportPack}
          isExportingPack={isExportingPack}
          packError={packError}
        />
      </main>

      <footer className="mt-12 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] py-5">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 text-xs text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>
            StikerWA: Format standar WhatsApp 512x512 WebP (Statis maks 100 KB, Animasi maks 500 KB).
          </span>
          <span>Semua pemrosesan foto, video, dan audio berjalan lokal di browser Anda.</span>
        </div>
      </footer>

      <AddToWaModal
        open={addToWaOpen}
        sticker={generated}
        myWaPhone={myWaPhone}
        onMyWaPhoneChange={setMyWaPhone}
        onOpenWaMe={handleOpenWaMe}
        botUrl={bot.botUrl}
        onBotUrlChange={bot.setBotUrl}
        botToken={bot.botToken}
        onBotTokenChange={bot.setBotToken}
        targetRecipient={bot.targetRecipient}
        onTargetRecipientChange={bot.setTargetRecipient}
        sendMode={bot.sendMode}
        onSendModeChange={bot.setSendMode}
        botState={bot.botState}
        isChecking={bot.isChecking}
        isSending={bot.isSending}
        isRequestingCode={bot.isRequestingCode}
        pairingCode={bot.pairingCode}
        connectError={bot.connectError}
        sendNotice={bot.sendNotice}
        onCheckStatus={() => void bot.checkStatus(false)}
        onRequestPairingCode={(phone) => void bot.requestPairingCode(phone)}
        onSendNow={() => {
          if (generated) {
            void bot.sendStickerToWa(generated, bot.targetRecipient || 'self', true);
          }
        }}
        onDownloadFile={handleDownloadSticker}
        onShareToWa={handleShareToWa}
        onAddToPack={handleAddToPack}
        onExportPackNow={() => void handleExportPack()}
        packCount={packStickers.length}
        onClose={() => setAddToWaOpen(false)}
      />

      <GuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
    </div>
  );
}

export default App;
