declare module 'upng-js' {
  export interface UpngFrame {
    rect: { x: number; y: number; width: number; height: number };
    delay: number;
    dispose: number;
    blend: number;
  }

  export interface UpngImage {
    width: number;
    height: number;
    depth: number;
    ctype: number;
    frames: UpngFrame[];
    tabs: {
      acTL?: { num_frames: number; num_plays: number };
    };
    data: Uint8Array;
  }

  export function decode(buffer: ArrayBuffer | Uint8Array): UpngImage;
  export function toRGBA8(img: UpngImage): ArrayBuffer[];
}
