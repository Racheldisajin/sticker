import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from 'react';
import { AddToWaModal } from './components/AddToWaModal';
import { GuideModal } from './components/GuideModal';
import { LineStickerPanel } from './components/LineStickerPanel';
import { SettingsModal } from './components/SettingsModal';
import { DEFAULT_CHANNEL_URL, useWhatsappBot } from './hooks/useWhatsappBot';
import { extractAudioClipFromMedia } from './lib/audioExtractor';
import {
  AnimatedExportProgress,
  formatBytes,
  generateStaticStickerWebp,
  renderStickerFrame,
} from './lib/canvasRenderer';
import { createSamplePhotoFile, createSampleVideoFile } from './lib/sampleGenerator';
import { exportStickerVideo } from './lib/videoExporter';
import { buildWaMeUrl } from './lib/waLinks';
import { buildStickerAudioArchive, buildWastickersArchive } from './lib/wastickersPacker';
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
    if (typeof window === 'undefined') return true;
    const saved = window.localStorage.getItem('stikerwa_theme');
    return saved ? saved === 'dark' : true;
  });

  const [modeTab, setModeTab] = useState<'video' | 'image' | 'line'>('video');
  const [loadedMedia, setLoadedMedia] = useState<LoadedMedia | null>(null);
  const [customAudioFile, setCustomAudioFile] = useState<File | null>(null);
  const [config, setConfig] = useState<StickerEditConfig>(DEFAULT_EDIT_CONFIG);
  const [isDragging, setIsDragging] = useState(false);

  const [isGenerating, setIsGenerating] = useState(false);
  const [progress, setProgress] = useState<AnimatedExportProgress | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const [generated, setGenerated] = useState<GeneratedSticker | null>(null);
  const [resultMuted, setResultMuted] = useState(true);
  const [packStickers, setPackStickers] = useState<GeneratedSticker[]>([]);
  const [packMeta, setPackMeta] = useState<StickerPackMeta>({
    title: 'Stiker Harian WA',
    author: 'StikerWA',
  });
  const [isExportingPack, setIsExportingPack] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);

  const [guideOpen, setGuideOpen] = useState(false);
  const [addToWaOpen, setAddToWaOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'edit' | 'bot' | 'pack'>('bot');

  const [myWaPhone, setMyWaPhone] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('stikerwa_my_phone') || '';
  });

  useEffect(() => {
    window.localStorage.setItem('stikerwa_my_phone', myWaPhone);
  }, [myWaPhone]);

  const bot = useWhatsappBot();

  const hiddenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const resultVideoRef = useRef<HTMLVideoElement | null>(null);
  const resultAudioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lineBatchStickersRef = useRef<GeneratedSticker[]>([]);
  const autoPlayNextRef = useRef(false);

  const revokeUnusedSticker = useCallback(
    (prev: GeneratedSticker | null) => {
      if (!prev) return;
      const inPack = packStickers.some((s) => s.id === prev.id);
      const inLineBatch = lineBatchStickersRef.current.some((s) => s.id === prev.id);
      if (!inPack && !inLineBatch) {
        revokeStickerUrls(prev);
      }
    },
    [packStickers],
  );

  useEffect(() => {
    if (!generated || !autoPlayNextRef.current) return;
    autoPlayNextRef.current = false;
    const audioEl = resultAudioRef.current;
    if (generated.audioPreviewUrl && audioEl) {
      setResultMuted(false);
      audioEl.currentTime = 0;
      void audioEl.play().catch(() => {
        setResultMuted(true);
      });
    }
  }, [generated]);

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

  // Keep hidden canvas updated for thumbnails/preview when needed
  useEffect(() => {
    const canvas = hiddenCanvasRef.current;
    if (!canvas || !loadedMedia) return;
    if (loadedMedia.kind === 'image' && loadedMedia.imageEl) {
      renderStickerFrame(canvas, loadedMedia.imageEl, config, WA_STICKER_SIZE);
    }
  }, [loadedMedia, config]);

  const loadFile = useCallback(async (file: File) => {
    setErrorMsg(null);
    setShareNotice(null);

    const isVideo =
      file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v)$/i.test(file.name);
    const isImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name);

    if (!isVideo && !isImage) {
      setErrorMsg('Format file tidak didukung. Pilih video (MP4/MOV/WEBM) atau gambar (JPG/PNG/WebP).');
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

        setModeTab('image');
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
            reject(new Error('Video gagal dimuat. Pastikan format MP4/MOV/WEBM standar.'));
          video.src = objectUrl;
        });

        const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
        const initialEnd = Math.min(rawDuration, 6, WA_MAX_VIDEO_SECONDS);

        setModeTab('video');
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

  const handleAudioInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    setCustomAudioFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void loadFile(file);
  };

  const handleLoadSample = async () => {
    try {
      setErrorMsg(null);
      if (modeTab === 'image') {
        const file = await createSamplePhotoFile();
        await loadFile(file);
      } else {
        setProgress({
          phase: 'sampling',
          current: 1,
          total: 1,
          message: 'Menyiapkan video contoh...',
        });
        const file = await createSampleVideoFile();
        await loadFile(file);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal menyiapkan contoh.');
    } finally {
      setProgress(null);
    }
  };

  const handleGenerate = async () => {
    if (!loadedMedia) {
      fileInputRef.current?.click();
      return;
    }

    setErrorMsg(null);
    setShareNotice(null);
    bot.clearSendNotice();
    resultAudioRef.current?.pause();
    setIsGenerating(true);
    setResultMuted(true);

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
          message: 'Mengekstrak audio...',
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
          revokeUnusedSticker(prev);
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
              message: `Memproses stiker (${elapsed.toFixed(1)}s / ${total.toFixed(1)}s)...`,
            });
          },
          controller.signal,
        );
        const hasCanvasEdits =
          config.shape !== 'none' ||
          config.fitMode !== 'cover' ||
          config.padding !== 0 ||
          config.zoom !== 1 ||
          config.offsetX !== 0 ||
          config.offsetY !== 0 ||
          config.bgRemovalMode !== 'none' ||
          config.borderEnabled ||
          config.topText.trim().length > 0 ||
          config.bottomText.trim().length > 0;
        const previewUrl = URL.createObjectURL(result.blob);
        setGenerated((prev) => {
          revokeUnusedSticker(prev);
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
            sourceMediaFile: loadedMedia.file,
            trimStart: config.trimStart,
            trimEnd: config.trimEnd,
            speed: config.speed,
            hasCanvasEdits,
            hasCustomAudio: Boolean(customAudioFile),
            createdAt: Date.now(),
          };
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setErrorMsg('Proses dibatalkan.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Gagal membuat stiker.');
      }
    } finally {
      setIsGenerating(false);
      setProgress(null);
      abortControllerRef.current = null;
    }
  };

  const handleToggleSpeaker = () => {
    const nextMuted = !resultMuted;
    setResultMuted(nextMuted);

    if (generated?.audioPreviewUrl && resultAudioRef.current) {
      if (resultVideoRef.current) {
        resultVideoRef.current.muted = true;
      }
      if (nextMuted) {
        resultAudioRef.current.pause();
        resultAudioRef.current.currentTime = 0;
      } else {
        if (resultVideoRef.current && Number.isFinite(resultAudioRef.current.duration) && resultAudioRef.current.duration > 0) {
          resultAudioRef.current.currentTime =
            resultVideoRef.current.currentTime % resultAudioRef.current.duration;
        } else {
          resultAudioRef.current.currentTime = 0;
        }
        void resultAudioRef.current.play().catch(() => {});
      }
    } else if (generated?.kind === 'video' && resultVideoRef.current) {
      resultVideoRef.current.muted = nextMuted;
      if (!nextMuted) {
        resultVideoRef.current.currentTime = 0;
        void resultVideoRef.current.play().catch(() => {});
      }
    }
  };

  const handlePrimarySendToWa = () => {
    if (!generated) return;
    if (bot.isConnected) {
      void bot.sendStickerToWa(generated, 'self', true);
    } else {
      setAddToWaOpen(true);
    }
  };

  const handleSendToChannel = () => {
    if (!generated) return;
    if (bot.isConnected) {
      const channelTarget = isChannelTarget ? bot.targetRecipient : DEFAULT_CHANNEL_URL;
      void bot.sendStickerToWa(generated, channelTarget, true);
    } else {
      setAddToWaOpen(true);
    }
  };

  const handleDownloadSticker = (sticker: GeneratedSticker) => {
    triggerDownload(sticker.blob, sticker.name);
  };

  const handleOpenWaMe = (sticker: GeneratedSticker, phoneInput: string) => {
    triggerDownload(sticker.blob, sticker.name);
    const waMeUrl = buildWaMeUrl(phoneInput);
    window.open(waMeUrl, '_blank', 'noopener,noreferrer');
    setShareNotice(`File ${sticker.name} diunduh dan ${waMeUrl} dibuka.`);
  };

  const handleShareToWa = async (sticker: GeneratedSticker) => {
    setShareNotice(null);
    const file = new File([sticker.blob], sticker.name, { type: sticker.mimeType });
    const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };

    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: 'Stiker WhatsApp' });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    } else {
      triggerDownload(sticker.blob, sticker.name);
      setShareNotice(`File ${sticker.name} diunduh (Share langsung hanya tersedia di browser HP).`);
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

  const handleExportPack = async () => {
    setPackError(null);
    setIsExportingPack(true);
    try {
      const { blob, filename } = await buildWastickersArchive(packStickers, packMeta);
      triggerDownload(blob, filename);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Gagal ekspor .wastickers.');
    } finally {
      setIsExportingPack(false);
    }
  };

  const normalizeLineMeta = (meta: { title: string; author: string }): StickerPackMeta => ({
    title: meta.title.slice(0, 64) || 'Paket Stiker LINE',
    author: meta.author.slice(0, 64) || 'StikerWA',
  });

  const handleLineGeneratedSingle = (
    sticker: GeneratedSticker,
    options?: { autoPlayAudio?: boolean },
  ) => {
    setErrorMsg(null);
    setShareNotice(null);
    bot.clearSendNotice();
    resultAudioRef.current?.pause();
    setResultMuted(true);
    autoPlayNextRef.current = Boolean(options?.autoPlayAudio);

    if (generated?.id === sticker.id && options?.autoPlayAudio && sticker.audioPreviewUrl) {
      autoPlayNextRef.current = false;
      const audioEl = resultAudioRef.current;
      if (audioEl) {
        setResultMuted(false);
        audioEl.currentTime = 0;
        void audioEl.play().catch(() => {
          setResultMuted(true);
        });
      }
      return;
    }

    setGenerated((prev) => {
      revokeUnusedSticker(prev);
      return sticker;
    });
  };

  const handleLineSyncBatchStickers = (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => {
    const nextIds = new Set(stickers.map((s) => s.id));
    for (const old of lineBatchStickersRef.current) {
      if (!nextIds.has(old.id) && old.id !== generated?.id) {
        revokeStickerUrls(old);
      }
    }
    lineBatchStickersRef.current = stickers;

    setPackMeta(normalizeLineMeta(meta));
    setPackStickers(stickers.slice(0, WA_MAX_PACK_STICKERS));
    setPackError(null);
  };

  const handleLineExportPackBatch = async (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => {
    const nextMeta = normalizeLineMeta(meta);
    setPackMeta(nextMeta);
    setPackStickers(stickers.slice(0, WA_MAX_PACK_STICKERS));
    setPackError(null);
    setIsExportingPack(true);
    try {
      const { blob, filename } = await buildWastickersArchive(stickers, nextMeta);
      triggerDownload(blob, filename);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Gagal ekspor paket .wastickers.');
      throw err;
    } finally {
      setIsExportingPack(false);
    }
  };

  const handleLineExportAudioZipBatch = async (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => {
    const nextMeta = normalizeLineMeta(meta);
    setPackError(null);
    setIsExportingPack(true);
    try {
      const { blob, filename } = await buildStickerAudioArchive(stickers, nextMeta);
      triggerDownload(blob, filename);
    } catch (err) {
      setPackError(err instanceof Error ? err.message : 'Gagal membuat file ZIP stiker.');
      throw err;
    } finally {
      setIsExportingPack(false);
    }
  };

  const handleLineSendPackBatch = async (
    stickers: GeneratedSticker[],
    meta: { title: string; author: string },
  ) => {
    const nextMeta = normalizeLineMeta(meta);
    setPackMeta(nextMeta);
    setPackStickers(stickers.slice(0, WA_MAX_PACK_STICKERS));
    setPackError(null);
    return await bot.sendStickerPackToWa(stickers, nextMeta, 'self');
  };

  const handleLineSendSoundBatch = async (
    stickers: GeneratedSticker[],
    target: 'self' | 'channel',
    options?: {
      onProgress?: (done: number, total: number) => void;
      signal?: AbortSignal;
    },
  ) => {
    const recipient =
      target === 'channel'
        ? isChannelTarget
          ? bot.targetRecipient
          : DEFAULT_CHANNEL_URL
        : 'self';
    return await bot.sendSoundStickersBatchToWa(stickers, recipient, options);
  };

  const hasAudioInResult = Boolean(
    generated && (generated.audioPreviewUrl || (generated.kind === 'video' && generated.audioBlob)),
  );
  const isChannelTarget =
    bot.targetRecipient.includes('whatsapp.com/channel/') ||
    bot.targetRecipient.includes('@newsletter');

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-page)] text-[var(--text-primary)]">
      {/* Minimal Top Bar */}
      <header className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
              <path
                d="M4 6C4 4.89543 4.89543 4 6 4H22C23.1046 4 24 4.89543 24 6V17L17 24H6C4.89543 24 4 23.1046 4 22V6Z"
                fill="var(--accent-bg)"
              />
              <path d="M17 24V18C17 17.4477 17.4477 17 18 17H24L17 24Z" fill="#042f2e" fillOpacity="0.35" />
            </svg>
            <span className="text-base font-bold tracking-tight">StikerWA</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setSettingsSection('bot');
                setSettingsOpen(true);
              }}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-md border px-3 text-xs font-semibold ${
                bot.isConnected
                  ? 'border-[var(--accent-bg)] bg-[var(--accent-soft)] text-[var(--accent-soft-fg)]'
                  : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${bot.isConnected ? 'bg-emerald-500' : 'bg-slate-400'}`}
              />
              {bot.isConnected ? 'Bot WA Aktif' : 'Bot WA Offline'}
            </button>

            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              Panduan
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((prev) => !prev)}
              aria-label={darkMode ? 'Aktifkan tema terang' : 'Aktifkan tema gelap'}
              className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
            >
              {darkMode ? 'Terang' : 'Gelap'}
            </button>
          </div>
        </div>
      </header>

      {/* Centered Simple Single-Card Studio */}
      <main className="mx-auto flex w-full max-w-[540px] flex-1 flex-col justify-center px-4 py-8">
        <div className="text-center">
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            Buat Stiker Suara WhatsApp
          </h1>
          <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
            Ubah <strong className="text-[var(--text-primary)]">video</strong>,{' '}
            <strong className="text-[var(--text-primary)]">gambar + audio</strong>, atau{' '}
            <strong className="text-[var(--text-primary)]">link stiker LINE</strong> untuk WhatsApp.
          </p>
        </div>

        <input
          ref={fileInputRef}
          id="media-upload"
          type="file"
          accept={modeTab === 'video' ? 'video/mp4,video/webm,video/quicktime' : 'image/*'}
          onChange={handleFileInput}
          className="sr-only"
        />
        <input
          ref={audioInputRef}
          id="custom-audio-upload"
          type="file"
          accept="audio/*,.mp3,.wav,.ogg,.m4a"
          onChange={handleAudioInput}
          className="sr-only"
        />
        <canvas ref={hiddenCanvasRef} width={WA_STICKER_SIZE} height={WA_STICKER_SIZE} className="sr-only" />

        {/* Main Card */}
        <section
          aria-label="Pembuat stiker WhatsApp"
          className="mt-6 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5"
        >
          {/* Mode Switcher + Gear Settings */}
          <div className="flex items-center gap-2">
            <div
              role="tablist"
              aria-label="Pilih sumber media stiker"
              className="grid flex-1 grid-cols-3 gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-page)] p-1"
            >
              <button
                type="button"
                role="tab"
                aria-selected={modeTab === 'video'}
                onClick={() => setModeTab('video')}
                className={`min-h-[44px] rounded-md text-xs font-semibold transition-colors sm:text-sm ${
                  modeTab === 'video'
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Video
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modeTab === 'image'}
                onClick={() => setModeTab('image')}
                className={`min-h-[44px] rounded-md text-xs font-semibold transition-colors sm:text-sm ${
                  modeTab === 'image'
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Gambar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modeTab === 'line'}
                onClick={() => {
                  setErrorMsg(null);
                  setModeTab('line');
                }}
                className={`min-h-[44px] rounded-md text-xs font-semibold transition-colors sm:text-sm ${
                  modeTab === 'line'
                    ? 'bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Link LINE
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setSettingsSection(loadedMedia ? 'edit' : 'bot');
                setSettingsOpen(true);
              }}
              aria-label="Buka pengaturan edit, bot WA, dan paket"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-page)] px-3 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                <path
                  d="M12 15C13.6569 15 15 13.6569 15 12C15 10.3431 13.6569 9 12 9C10.3431 9 9 10.3431 9 12C9 13.6569 10.3431 15 12 15Z"
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <path
                  d="M19.4 15A1.65 1.65 0 0 0 19.73 16.82L19.79 16.88A2 2 0 1 1 16.96 19.71L16.9 19.65A1.65 1.65 0 0 0 15.08 19.32A1.65 1.65 0 0 0 14 20.85V21A2 2 0 1 1 10 21V20.91A1.65 1.65 0 0 0 8.92 19.4A1.65 1.65 0 0 0 7.1 19.73L7.04 19.79A2 2 0 1 1 4.21 16.96L4.27 16.9A1.65 1.65 0 0 0 4.6 15.08A1.65 1.65 0 0 0 3.07 14H3A2 2 0 1 1 3 10H3.09A1.65 1.65 0 0 0 4.6 8.92A1.65 1.65 0 0 0 4.27 7.1L4.21 7.04A2 2 0 1 1 7.04 4.21L7.1 4.27A1.65 1.65 0 0 0 8.92 4.6H9A1.65 1.65 0 0 0 10 3.07V3A2 2 0 1 1 14 3V3.09A1.65 1.65 0 0 0 15.08 4.6A1.65 1.65 0 0 0 16.9 4.27L16.96 4.21A2 2 0 1 1 19.79 7.04L19.73 7.1A1.65 1.65 0 0 0 19.4 8.92V9A1.65 1.65 0 0 0 20.93 10H21A2 2 0 1 1 21 14H20.91A1.65 1.65 0 0 0 19.4 15Z"
                  stroke="currentColor"
                  strokeWidth="1.75"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>

          {modeTab === 'line' ? (
            <LineStickerPanel
              botUrl={bot.botUrl}
              botConnected={bot.isConnected}
              onGeneratedSingle={handleLineGeneratedSingle}
              onSyncBatchStickers={handleLineSyncBatchStickers}
              onExportPackBatch={handleLineExportPackBatch}
              onExportAudioZipBatch={handleLineExportAudioZipBatch}
              onSendPackBatch={handleLineSendPackBatch}
              onSendSoundBatchToWa={handleLineSendSoundBatch}
              onError={setErrorMsg}
            />
          ) : (
            <>
              {/* File Selector Box */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`mt-4 rounded-lg border p-3.5 transition-colors ${
                  isDragging
                    ? 'border-[#2563eb] bg-[#2563eb]/10'
                    : loadedMedia
                      ? 'border-[#2563eb] bg-[var(--bg-page)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-page)]'
                }`}
              >
                <label
                  htmlFor="media-upload"
                  className="flex min-h-[44px] items-center gap-3 text-left"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                    {modeTab === 'video' ? (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <rect x="3" y="6" width="13" height="12" rx="2" stroke="currentColor" strokeWidth="1.8" />
                        <path d="M16 10L21 7V17L16 14V10Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                      </svg>
                    ) : (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <rect x="3" y="4" width="18" height="16" rx="2" stroke="currentColor" strokeWidth="1.8" />
                        <circle cx="8.5" cy="9.5" r="1.5" fill="currentColor" />
                        <path d="M21 16L16 11L5 20" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                      </svg>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    {loadedMedia ? (
                      <>
                        <p className="truncate text-sm font-bold">
                          {loadedMedia.name}{' '}
                          <span className="font-mono-num font-normal text-[var(--text-secondary)]">
                            ({formatBytes(loadedMedia.file.size)})
                          </span>
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {loadedMedia.kind === 'video'
                            ? 'MP4/MOV/WEBM • ketuk untuk ganti video'
                            : 'JPG/PNG/WebP • ketuk untuk ganti gambar'}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm font-semibold">
                          {modeTab === 'video' ? 'Pilih video MP4 / MOV / WEBM' : 'Pilih gambar JPG / PNG / WebP'}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          Tarik file ke sini atau ketuk untuk memilih (maks. 20 MB)
                        </p>
                      </>
                    )}
                  </div>
                </label>

                {modeTab === 'image' && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
                    <label
                      htmlFor="custom-audio-upload"
                      className="inline-flex min-h-[44px] items-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                    >
                      {customAudioFile ? `Audio: ${customAudioFile.name}` : '+ Tambah Audio (MP3/WAV/OGG)'}
                    </label>
                    {customAudioFile && (
                      <button
                        type="button"
                        onClick={() => setCustomAudioFile(null)}
                        className="min-h-[44px] px-2 text-xs font-semibold text-red-500 hover:underline"
                      >
                        Hapus Audio
                      </button>
                    )}
                  </div>
                )}
              </div>

              {!loadedMedia && (
                <div className="mt-2 text-right">
                  <button
                    type="button"
                    onClick={handleLoadSample}
                    className="min-h-[44px] px-1 text-xs font-semibold text-[var(--text-secondary)] underline-offset-4 hover:text-[var(--text-primary)] hover:underline"
                  >
                    Coba pakai {modeTab === 'video' ? 'video contoh' : 'gambar contoh'}
                  </button>
                </div>
              )}

              {/* Primary Generate Button */}
              <div className="mt-4">
                {isGenerating ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => abortControllerRef.current?.abort()}
                      className="min-h-[48px] w-full rounded-lg border border-red-400 text-sm font-bold text-red-500 hover:bg-red-500/10"
                    >
                      Batal ({progress?.message || 'Memproses...'})
                    </button>
                    {progress && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="h-full bg-[#2563eb] transition-all"
                          style={{
                            width: `${Math.round((progress.current / Math.max(1, progress.total)) * 100)}%`,
                          }}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleGenerate}
                    className="min-h-[48px] w-full rounded-lg bg-[#2563eb] px-5 text-sm font-bold text-white transition-colors hover:bg-[#1d4ed8]"
                  >
                    Generate Stiker
                  </button>
                )}
              </div>
            </>
          )}

          {errorMsg && (
            <p role="alert" className="mt-3 text-center text-xs font-medium text-red-500">
              {errorMsg}
            </p>
          )}

          {!generated && bot.connectError && (
            <p role="alert" className="mt-3 text-center text-xs font-medium text-red-500">
              {bot.connectError}
            </p>
          )}

          {/* Result Area inside same card */}
          {generated && (
            <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-500">Selesai!</span>
                <span className="font-mono-num text-[var(--text-secondary)]">
                  512x512 • {formatBytes(generated.sizeBytes)}
                  {generated.durationMs ? ` • ${(generated.durationMs / 1000).toFixed(1)} dtk` : ''}
                </span>
              </div>

              <div className="mt-4 flex flex-col items-center">
                <div
                  className={`relative h-[200px] w-[200px] overflow-hidden rounded-xl ${
                    generated.fileExtension === 'webp' ? 'bg-[var(--bg-page)]' : 'bg-transparent'
                  }`}
                >
                  {generated.fileExtension !== 'webp' ? (
                    <video
                      ref={resultVideoRef}
                      src={generated.previewUrl}
                      width={200}
                      height={200}
                      autoPlay
                      loop
                      muted={generated.audioPreviewUrl ? true : resultMuted}
                      playsInline
                      aria-label="Hasil stiker video"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <img
                      src={generated.previewUrl}
                      alt="Hasil stiker WhatsApp"
                      width={200}
                      height={200}
                      className="h-full w-full object-contain"
                    />
                  )}

                  {generated.audioPreviewUrl && (
                    <audio
                      ref={resultAudioRef}
                      src={generated.audioPreviewUrl}
                      loop={generated.fileExtension !== 'webp'}
                      onEnded={
                        generated.fileExtension === 'webp' ? () => setResultMuted(true) : undefined
                      }
                      className="sr-only"
                    />
                  )}

                  {hasAudioInResult && (
                    <button
                      type="button"
                      onClick={handleToggleSpeaker}
                      aria-label={resultMuted ? 'Aktifkan suara stiker' : 'Matikan suara stiker'}
                      className="absolute top-2 left-2 inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-950/75 text-white hover:bg-slate-950"
                    >
                      {resultMuted ? (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <path d="M11 5L6 9H2V15H6L11 19V5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                          <path d="M22 9L16 15M16 9L22 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                      ) : (
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <path d="M11 5L6 9H2V15H6L11 19V5Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                          <path d="M15.5 8.5C16.8 9.8 16.8 14.2 15.5 15.5M18.5 6C21 8.8 21 15.2 18.5 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                      )}
                    </button>
                  )}
                </div>

                {hasAudioInResult && (
                  <p className="mt-2.5 text-xs text-[var(--text-secondary)]">
                    Klik ikon speaker untuk suara on/off.
                  </p>
                )}

                {/* Primary WA Action Buttons */}
                {bot.isConnected ? (
                  <div className="mt-4 flex w-full flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      disabled={bot.isSending}
                      onClick={handlePrimarySendToWa}
                      className="inline-flex min-h-[48px] flex-1 basis-[180px] items-center justify-center gap-2 rounded-full bg-[var(--accent-bg)] px-5 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                        <path
                          d="M21 11.5A8.5 8.5 0 0 1 8.8 19.1L3 21L4.9 15.2A8.5 8.5 0 1 1 21 11.5Z"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>{bot.isSending ? 'Mengirim...' : 'Kirim ke WA Saya'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={bot.isSending}
                      onClick={handleSendToChannel}
                      className="inline-flex min-h-[48px] flex-1 basis-[180px] items-center justify-center gap-2 rounded-full border border-[var(--accent-bg)] bg-[var(--accent-soft)] px-5 text-sm font-bold text-[var(--accent-soft-fg)] transition-opacity hover:opacity-90 disabled:opacity-50"
                    >
                      <span>{bot.isSending ? 'Mengirim...' : 'Kirim ke saluran WA'}</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={bot.isSending}
                    onClick={handlePrimarySendToWa}
                    className="mt-4 inline-flex min-h-[48px] w-full max-w-[280px] items-center justify-center gap-2 rounded-full bg-[var(--accent-bg)] px-6 text-sm font-bold text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path
                        d="M21 11.5A8.5 8.5 0 0 1 8.8 19.1L3 21L4.9 15.2A8.5 8.5 0 1 1 21 11.5Z"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span>Tambahkan ke WA</span>
                  </button>
                )}

                {!bot.isConnected && (
                  <p className="mt-2 text-center text-xs text-[var(--text-secondary)]">
                    Bot pengirim lokal sedang offline. Klik Tambahkan ke WA untuk opsi <span className="font-semibold">wa.me</span>, unduh, atau menyalakan <code className="font-mono-num">wa-bot</code>.
                  </p>
                )}

                {bot.sendNotice && (
                  <p role="status" className="mt-2.5 text-center text-xs font-medium text-emerald-500">
                    {bot.sendNotice}
                  </p>
                )}

                {bot.connectError && (
                  <p role="alert" className="mt-2.5 text-center text-xs text-red-500">
                    {bot.connectError}
                  </p>
                )}

                {/* Compact Secondary Links */}
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadSticker(generated)}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Unduh .{generated.fileExtension}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenWaMe(generated, myWaPhone)}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    wa.me
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShareToWa(generated)}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Bagikan (HP)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleAddToPack(generated);
                      setSettingsSection('pack');
                      setSettingsOpen(true);
                    }}
                    className="min-h-[44px] rounded-md border border-[var(--border-hairline)] px-3 text-xs font-semibold hover:bg-[var(--bg-subtle)]"
                  >
                    Paket ({packStickers.length})
                  </button>
                </div>

                {shareNotice && (
                  <p role="status" className="mt-2 text-center text-xs text-[var(--text-secondary)]">
                    {shareNotice}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      </main>

      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] py-4 text-center text-xs text-[var(--text-secondary)]">
        StikerWA: Pemrosesan foto, video MP4, dan audio berjalan lokal di browser Anda.
      </footer>

      <SettingsModal
        open={settingsOpen}
        initialSection={settingsSection}
        hasMedia={Boolean(loadedMedia)}
        mediaKind={loadedMedia?.kind ?? (modeTab === 'line' ? 'image' : modeTab)}
        videoDuration={loadedMedia?.durationSec ?? 4}
        config={config}
        customAudioName={customAudioFile?.name ?? null}
        onSelectCustomAudio={setCustomAudioFile}
        onConfigChange={setConfig}
        onResetConfig={() => {
          setCustomAudioFile(null);
          setConfig((prev) => ({
            ...DEFAULT_EDIT_CONFIG,
            trimStart: 0,
            trimEnd:
              loadedMedia?.kind === 'video'
                ? Number(Math.min(loadedMedia.durationSec ?? 4, 6, WA_MAX_VIDEO_SECONDS).toFixed(1))
                : prev.trimEnd,
          }));
        }}
        generated={generated}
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
        packStickers={packStickers}
        packMeta={packMeta}
        onPackMetaChange={setPackMeta}
        onRemoveSticker={(id) => setPackStickers((prev) => prev.filter((s) => s.id !== id))}
        onClearPack={() => {
          setPackStickers([]);
          setPackError(null);
        }}
        onDownloadSingle={handleDownloadSticker}
        onExportPack={() => void handleExportPack()}
        onExportAudioZip={() => void handleLineExportAudioZipBatch(packStickers, packMeta)}
        onSendPackToWa={() => void bot.sendStickerPackToWa(packStickers, packMeta, 'self')}
        onSendSoundBatchToWa={(target, options) =>
          handleLineSendSoundBatch(packStickers, target, options)
        }
        isExportingPack={isExportingPack}
        packError={packError}
        onClose={() => setSettingsOpen(false)}
      />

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
