export type MediaKind = 'image' | 'video';

export type StickerShape = 'none' | 'rounded' | 'circle' | 'squircle';

export type FitMode = 'contain' | 'cover';

export type BgRemovalMode = 'none' | 'edge-flood' | 'color-key';

export interface StickerEditConfig {
  shape: StickerShape;
  fitMode: FitMode;
  zoom: number;
  offsetX: number;
  offsetY: number;
  padding: number;
  bgRemovalMode: BgRemovalMode;
  bgKeyColor: string;
  bgTolerance: number;
  borderEnabled: boolean;
  borderColor: string;
  borderWidth: number;
  topText: string;
  bottomText: string;
  textColor: string;
  textStrokeColor: string;
  textSize: number;
  // Video & Audio controls
  trimStart: number;
  trimEnd: number;
  fps: number;
  speed: number;
  includeAudio: boolean;
}

export type WaSendMode = 'video-square' | 'sound-sticker';

export interface GeneratedSticker {
  id: string;
  kind: MediaKind;
  name: string;
  blob: Blob;
  previewUrl: string;
  sizeBytes: number;
  maxBytes?: number;
  mimeType: string;
  fileExtension: 'webp' | 'mp4' | 'webm';
  width: number;
  height: number;
  durationMs?: number;
  frameCount?: number;
  qualityUsed: number;
  thumbnailBase64?: string;
  audioBlob?: Blob;
  audioPreviewUrl?: string;
  audioSizeBytes?: number;
  audioDurationMs?: number;
  sourceMediaFile?: File;
  trimStart?: number;
  trimEnd?: number;
  speed?: number;
  hasCanvasEdits?: boolean;
  hasCustomAudio?: boolean;
  createdAt: number;
}

export interface StickerPackMeta {
  title: string;
  author: string;
}

export const WA_STATIC_MAX_BYTES = 100 * 1024;
export const WA_ANIMATED_MAX_BYTES = 500 * 1024;
export const WA_STICKER_SIZE = 512;
export const WA_TRAY_SIZE = 96;
export const WA_MAX_VIDEO_SECONDS = 10;
export const WA_MIN_PACK_STICKERS = 3;
export const WA_MAX_PACK_STICKERS = 30;

export const DEFAULT_EDIT_CONFIG: StickerEditConfig = {
  shape: 'none',
  fitMode: 'cover',
  zoom: 1,
  offsetX: 0,
  offsetY: 0,
  padding: 0,
  bgRemovalMode: 'none',
  bgKeyColor: '#ffffff',
  bgTolerance: 28,
  borderEnabled: false,
  borderColor: '#ffffff',
  borderWidth: 10,
  topText: '',
  bottomText: '',
  textColor: '#ffffff',
  textStrokeColor: '#0f172a',
  textSize: 44,
  trimStart: 0,
  trimEnd: 4,
  fps: 12,
  speed: 1,
  includeAudio: true,
};
