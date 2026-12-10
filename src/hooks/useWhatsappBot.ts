import { useCallback, useEffect, useState } from 'react';
import { blobToBase64 } from '../lib/audioExtractor';
import { createStickerPackThumbnails } from '../lib/canvasRenderer';
import { GeneratedSticker, StickerPackMeta, WA_MIN_PACK_STICKERS, WaSendMode } from '../types/sticker';

export interface BotStatusResponse {
  status: 'connecting' | 'qr' | 'connected' | 'disconnected';
  qrDataUrl?: string | null;
  pairingCode?: string | null;
  user?: {
    id?: string;
    name?: string;
  } | null;
  ffmpegAvailable?: boolean;
  botBuild?: number;
}

const EXPECTED_BOT_BUILD = 5;
const DEFAULT_BOT_URL = 'http://localhost:3001';
export const DEFAULT_CHANNEL_URL = 'https://whatsapp.com/channel/0029VbEV6PaDJ6H1FkyJs92t';

async function parseBotJson<T>(res: Response, endpointLabel: string): Promise<T> {
  const rawText = await res.text();
  try {
    return JSON.parse(rawText) as T;
  } catch {
    if (res.status === 404 || rawText.trimStart().startsWith('<')) {
      throw new Error(
        `Endpoint ${endpointLabel} belum aktif di server wa-bot yang berjalan (HTTP ${res.status}). Hentikan terminal wa-bot (Ctrl+C) lalu jalankan ulang: cd wa-bot; npm start`,
      );
    }
    throw new Error(`Respons server wa-bot tidak valid (HTTP ${res.status}).`);
  }
}

export function useWhatsappBot() {
  const [botUrl, setBotUrl] = useState<string>(() => {
    if (typeof window === 'undefined') return DEFAULT_BOT_URL;
    return window.localStorage.getItem('stikerwa_bot_url') || DEFAULT_BOT_URL;
  });
  const [botToken, setBotToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem('stikerwa_bot_token') || '';
  });
  const [targetRecipient, setTargetRecipient] = useState<string>(() => {
    if (typeof window === 'undefined') return DEFAULT_CHANNEL_URL;
    const saved = window.localStorage.getItem('stikerwa_target_recipient');
    return saved !== null ? saved : DEFAULT_CHANNEL_URL;
  });
  const [sendMode, setSendMode] = useState<WaSendMode>(() => {
    if (typeof window === 'undefined') return 'sound-sticker';
    const saved = window.localStorage.getItem('stikerwa_send_mode');
    return saved === 'video-square' ? 'video-square' : 'sound-sticker';
  });

  const [botState, setBotState] = useState<BotStatusResponse | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isRequestingCode, setIsRequestingCode] = useState(false);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  const normalizedUrl = botUrl.trim().replace(/\/+$/, '');

  useEffect(() => {
    window.localStorage.setItem('stikerwa_bot_url', botUrl);
  }, [botUrl]);

  useEffect(() => {
    window.localStorage.setItem('stikerwa_bot_token', botToken);
  }, [botToken]);

  useEffect(() => {
    window.localStorage.setItem('stikerwa_target_recipient', targetRecipient);
  }, [targetRecipient]);

  useEffect(() => {
    window.localStorage.setItem('stikerwa_send_mode', sendMode);
  }, [sendMode]);

  const buildHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (botToken.trim()) {
      headers['x-bot-token'] = botToken.trim();
    }
    return headers;
  }, [botToken]);

  const checkStatus = useCallback(
    async (silent = false) => {
      if (!normalizedUrl) {
        if (!silent) setConnectError('Masukkan URL server bot WA terlebih dahulu.');
        return null;
      }
      if (!silent) {
        setIsChecking(true);
        setConnectError(null);
      }
      try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), silent ? 2000 : 8000);
        const res = await fetch(`${normalizedUrl}/api/status`, {
          headers: buildHeaders(),
          signal: controller.signal,
        });
        window.clearTimeout(timer);

        if (!res.ok) {
          const text = await res.text();
          throw new Error(text || `Server bot merespons HTTP ${res.status}.`);
        }
        const data = await parseBotJson<BotStatusResponse>(res, '/api/status');
        setBotState(data);
        setConnectError(null);
        if (data.status === 'connected') {
          setPairingCode(null);
        }
        return data;
      } catch (err) {
        setBotState(null);
        if (!silent) {
          setConnectError(
            err instanceof Error
              ? `Tidak dapat terhubung ke ${normalizedUrl} (${err.message}). Pastikan server wa-bot sudah dijalankan.`
              : 'Gagal menghubungi server bot WA.',
          );
        }
        return null;
      } finally {
        if (!silent) setIsChecking(false);
      }
    },
    [normalizedUrl, buildHeaders],
  );

  // Silent initial probe on page load so connected users get 1-click "Tambahkan ke WA"
  useEffect(() => {
    void checkStatus(true);
  }, [checkStatus]);

  // Auto-poll while waiting for QR scan or pairing code confirmation
  useEffect(() => {
    if (!botState || (botState.status !== 'qr' && botState.status !== 'connecting')) {
      return;
    }
    const timer = window.setInterval(() => {
      void checkStatus(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [botState, checkStatus]);

  const requestPairingCode = useCallback(
    async (phone: string) => {
      setIsRequestingCode(true);
      setConnectError(null);
      setPairingCode(null);
      try {
        const res = await fetch(`${normalizedUrl}/api/pairing-code`, {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({ phone }),
        });
        const data = await parseBotJson<{ success?: boolean; code?: string; error?: string }>(
          res,
          '/api/pairing-code',
        );
        if (!res.ok || !data.success || !data.code) {
          throw new Error(data.error || `Gagal meminta kode tautan (HTTP ${res.status}).`);
        }
        setPairingCode(data.code);
      } catch (err) {
        setConnectError(err instanceof Error ? err.message : 'Gagal meminta kode tautan WA.');
      } finally {
        setIsRequestingCode(false);
      }
    },
    [normalizedUrl, buildHeaders],
  );

  const logout = useCallback(async () => {
    setConnectError(null);
    setSendNotice(null);
    setPairingCode(null);
    try {
      const res = await fetch(`${normalizedUrl}/api/logout`, {
        method: 'POST',
        headers: buildHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await checkStatus(false);
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : 'Gagal memutus sesi WhatsApp.');
    }
  }, [normalizedUrl, buildHeaders, checkStatus]);

  const postStickerRequest = useCallback(
    async (
      sticker: GeneratedSticker,
      targetPhone: string,
      sendAudioToo: boolean,
      modeOverride?: WaSendMode,
      signal?: AbortSignal,
    ) => {
      const isVideoFile = sticker.fileExtension !== 'webp';
      const canUseOriginalSource =
        isVideoFile &&
        !sticker.hasCanvasEdits &&
        Boolean(sticker.sourceMediaFile) &&
        (sticker.sourceMediaFile?.size ?? 0) <= 25 * 1024 * 1024;

      const stickerBase64 = isVideoFile ? null : await blobToBase64(sticker.blob);
      const videoBase64 = isVideoFile
        ? await blobToBase64(canUseOriginalSource ? sticker.sourceMediaFile! : sticker.blob)
        : null;
      const videoMime = isVideoFile
        ? canUseOriginalSource
          ? sticker.sourceMediaFile?.type || 'video/mp4'
          : sticker.mimeType
        : undefined;
      const audioBase64 =
        sendAudioToo && sticker.audioBlob ? await blobToBase64(sticker.audioBlob) : null;
      const sourceAudioBase64 =
        isVideoFile &&
        sendAudioToo &&
        !canUseOriginalSource &&
        !audioBase64 &&
        sticker.sourceMediaFile &&
        sticker.sourceMediaFile.size <= 25 * 1024 * 1024
          ? await blobToBase64(sticker.sourceMediaFile)
          : null;

      const res = await fetch(`${normalizedUrl}/api/send-sticker`, {
        method: 'POST',
        headers: buildHeaders(),
        signal,
        body: JSON.stringify({
          to: targetPhone.trim() || 'self',
          sendMode: modeOverride ?? sendMode,
          stickerBase64,
          videoBase64,
          videoMime,
          isOriginalSource: canUseOriginalSource,
          hasCustomAudio: Boolean(sticker.hasCustomAudio),
          width: sticker.width,
          height: sticker.height,
          seconds: sticker.durationMs
            ? Math.max(1, Math.round(sticker.durationMs / 1000))
            : undefined,
          jpegThumbnailBase64: sticker.thumbnailBase64,
          audioBase64,
          sourceAudioBase64,
          sourceAudioMime: sourceAudioBase64 ? sticker.sourceMediaFile?.type : undefined,
          trimStart: sticker.trimStart,
          trimEnd: sticker.trimEnd,
          speed: sticker.speed,
        }),
      });

      const data = await parseBotJson<{
        success?: boolean;
        error?: string;
        toJid?: string;
        audioSent?: boolean;
        botBuild?: number;
        note?: string;
      }>(res, '/api/send-sticker');

      if (!res.ok || !data.success) {
        throw new Error(data.error || `Gagal mengirim stiker (HTTP ${res.status}).`);
      }

      return data;
    },
    [normalizedUrl, buildHeaders, sendMode],
  );

  const sendStickerToWa = useCallback(
    async (sticker: GeneratedSticker, targetPhone = 'self', sendAudioToo = true) => {
      setIsSending(true);
      setConnectError(null);
      setSendNotice(null);
      try {
        const data = await postStickerRequest(sticker, targetPhone, sendAudioToo);

        const isOutdatedBot = (data.botBuild ?? botState?.botBuild ?? 0) < EXPECTED_BOT_BUILD;
        const staleHint = isOutdatedBot
          ? ' Server wa-bot masih versi lama, restart terminal wa-bot (Ctrl+C lalu npm start) agar audio stiker aktif.'
          : '';

        setSendNotice(
          data.note
            ? `${data.note}${staleHint} Ketuk stiker di WhatsApp untuk memutar suara dan Tambah ke Favorit.`
            : `Terkirim ke ${data.toJid || 'akun WA Anda'}${
                data.audioSent ? ' beserta suara' : ''
              }.${staleHint} Ketuk stiker di WhatsApp untuk memutar suara dan Tambah ke Favorit.`,
        );
        return true;
      } catch (err) {
        setConnectError(err instanceof Error ? err.message : 'Gagal mengirim stiker ke WhatsApp.');
        return false;
      } finally {
        setIsSending(false);
      }
    },
    [postStickerRequest, botState?.botBuild],
  );

  const sendSoundStickersBatchToWa = useCallback(
    async (
      stickers: GeneratedSticker[],
      targetPhone = 'self',
      options?: {
        onProgress?: (done: number, total: number) => void;
        signal?: AbortSignal;
      },
    ) => {
      if (stickers.length === 0) {
        setConnectError('Minimal harus ada 1 stiker sebelum dikirim ke WA.');
        return { sentCount: 0, audioSentCount: 0, failedCount: 0 };
      }

      setIsSending(true);
      setConnectError(null);
      setSendNotice(null);

      let sentCount = 0;
      let audioSentCount = 0;
      let failedCount = 0;
      let lastError: string | null = null;
      let minBotBuild = Number.POSITIVE_INFINITY;

      try {
        for (let i = 0; i < stickers.length; i++) {
          if (options?.signal?.aborted) {
            throw new DOMException('Pengiriman dibatalkan', 'AbortError');
          }

          try {
            const data = await postStickerRequest(
              stickers[i],
              targetPhone,
              true,
              'sound-sticker',
              options?.signal,
            );
            sentCount += 1;
            if (data.audioSent) audioSentCount += 1;
            if (typeof data.botBuild === 'number') {
              minBotBuild = Math.min(minBotBuild, data.botBuild);
            }
          } catch (err) {
            if (err instanceof DOMException && err.name === 'AbortError') throw err;
            failedCount += 1;
            lastError = err instanceof Error ? err.message : 'Gagal mengirim salah satu stiker.';
          }

          options?.onProgress?.(i + 1, stickers.length);

          if (i < stickers.length - 1) {
            await new Promise<void>((resolve, reject) => {
              const timer = window.setTimeout(() => {
                options?.signal?.removeEventListener('abort', onAbort);
                resolve();
              }, 450);
              const onAbort = () => {
                window.clearTimeout(timer);
                reject(new DOMException('Pengiriman dibatalkan', 'AbortError'));
              };
              options?.signal?.addEventListener('abort', onAbort, { once: true });
            });
          }
        }

        if (sentCount === 0 && lastError) {
          throw new Error(lastError);
        }

        const effectiveBuild = Number.isFinite(minBotBuild)
          ? minBotBuild
          : (botState?.botBuild ?? 0);
        const staleHint =
          effectiveBuild < EXPECTED_BOT_BUILD
            ? ' Server wa-bot perlu di-restart (Ctrl+C lalu npm start) agar audio stiker aktif.'
            : '';

        setSendNotice(
          `${sentCount}/${stickers.length} stiker terkirim (${audioSentCount} bersuara)${
            failedCount > 0 ? `, ${failedCount} gagal` : ''
          }.${staleHint}`,
        );
        return { sentCount, audioSentCount, failedCount };
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setSendNotice(
            `Pengiriman dihentikan (${sentCount}/${stickers.length} stiker sempat terkirim, ${audioSentCount} bersuara).`,
          );
          throw err;
        }
        setConnectError(err instanceof Error ? err.message : 'Gagal mengirim batch stiker.');
        return { sentCount, audioSentCount, failedCount };
      } finally {
        setIsSending(false);
      }
    },
    [postStickerRequest, botState?.botBuild],
  );

  const sendStickerPackToWa = useCallback(
    async (stickers: GeneratedSticker[], meta: StickerPackMeta, targetPhone = 'self') => {
      if (stickers.length === 0) {
        setConnectError('Minimal harus ada 1 stiker di paket sebelum dikirim ke WA.');
        return false;
      }
      const webpStickers = stickers.filter((s) => s.fileExtension === 'webp').slice(0, 30);
      if (webpStickers.length < WA_MIN_PACK_STICKERS) {
        setConnectError(
          `WhatsApp mewajibkan minimal ${WA_MIN_PACK_STICKERS} stiker .webp agar paket bisa disimpan di akun WA.`,
        );
        return false;
      }

      setIsSending(true);
      setConnectError(null);
      setSendNotice(null);
      try {
        const { trayWebp, coverJpeg } = await createStickerPackThumbnails(webpStickers[0].blob);
        const [trayWebpBase64, coverJpegBase64, ...encodedStickers] = await Promise.all([
          blobToBase64(trayWebp),
          blobToBase64(coverJpeg),
          ...webpStickers.map(async (item, idx) => ({
            webpBase64: await blobToBase64(item.blob),
            fileName: `${String(idx + 1).padStart(2, '0')}.webp`,
            emojis: ['✨'],
            isAnimated: item.kind === 'video',
          })),
        ]);

        const res = await fetch(`${normalizedUrl}/api/send-sticker-pack`, {
          method: 'POST',
          headers: buildHeaders(),
          body: JSON.stringify({
            to: targetPhone.trim() || 'self',
            title: meta.title,
            author: meta.author,
            stickers: encodedStickers,
            trayWebpBase64,
            coverJpegBase64,
          }),
        });

        const data = await parseBotJson<{
          success?: boolean;
          error?: string;
          packCount?: number;
          botBuild?: number;
          note?: string;
        }>(res, '/api/send-sticker-pack');

        if (!res.ok || !data.success) {
          throw new Error(data.error || `Gagal mengirim paket stiker (HTTP ${res.status}).`);
        }

        const isOutdatedBot = (data.botBuild ?? botState?.botBuild ?? 0) < EXPECTED_BOT_BUILD;
        const staleHint = isOutdatedBot
          ? ' Server wa-bot perlu di-restart (Ctrl+C lalu npm start) agar format paket terbaru aktif.'
          : '';

        setSendNotice(
          data.note
            ? `${data.note}${staleHint} Buka chat WA Anda lalu ketuk Lihat Paket > Tambahkan ke stiker Anda.`
            : `Paket ${webpStickers.length} stiker dikirim ke akun WA Anda.${staleHint}`,
        );
        return true;
      } catch (err) {
        setConnectError(
          err instanceof Error ? err.message : 'Gagal mengirim paket stiker ke WhatsApp.',
        );
        return false;
      } finally {
        setIsSending(false);
      }
    },
    [normalizedUrl, buildHeaders, botState?.botBuild],
  );

  return {
    botUrl,
    setBotUrl,
    botToken,
    setBotToken,
    targetRecipient,
    setTargetRecipient,
    sendMode,
    setSendMode,
    botState,
    isConnected: botState?.status === 'connected',
    isChecking,
    isSending,
    isRequestingCode,
    pairingCode,
    connectError,
    sendNotice,
    clearSendNotice: () => setSendNotice(null),
    checkStatus,
    requestPairingCode,
    logout,
    sendStickerToWa,
    sendSoundStickersBatchToWa,
    sendStickerPackToWa,
  };
}
