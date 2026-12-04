declare module "gifuct-js" {
  export interface GifFrameRaw {
    dims: { top: number; left: number; width: number; height: number };
    delay: number;
    disposalType: number;
    patch: Uint8ClampedArray;
    pixels?: number[];
    colorTable?: number[][];
    transparentIndex?: number;
  }

  export interface GifImageFrame {
    image: {
      descriptor: { top: number; left: number; width: number; height: number };
    };
  }

  export interface ParsedGif {
    lsd: {
      width: number;
      height: number;
      colorTable: number[][];
      backgroundColorIndex: number;
      pixelAspectRatio: number;
      globalColorTableFlag: boolean;
      sortFlag: boolean;
      sizeOfGlobalColorTable: number;
    };
    frames: Partial<GifImageFrame>[];
    gct: number[][];
  }

  export function parseGIF(bytes: ArrayBuffer | Uint8Array): ParsedGif;
  export function decompressFrame(frame: GifImageFrame, gct: number[][], buildImagePatches: true): GifFrameRaw;
}
