import type { GradePreset, GradeSettings, ResolvedGrade } from './color-grade.mjs';
import type { CubeLut } from './lut.mjs';
import type { PrintLook, PrintOptions, PrintSettings } from './print.mjs';

export declare const GPU_PIXEL_LIMITS: Readonly<{ pixels: 16000000; workgroup: 64; dispatch: 65535; side: 8192 }>;
/** The WGSL compute shader: bindings 0 pixels (RGBA8 as u32), 1 settings, 2 decode table then LUT, 3 encode table. */
export declare const GPU_PIXEL_SHADER: string;

export type GpuPixelRun = {
  /** A preset name, partial settings or a `resolveGrade` result; omit (or null) for a LUT only. */
  grade?: GradePreset | Partial<GradeSettings> | ResolvedGrade | null;
  /** Grain seed, 0–4294967295 (0). */
  seed?: number;
  /** Applied after the grade; omit (or null) for a grade only. */
  lut?: CubeLut | null;
  /** LUT mix from the graded pixels, 0–1 (1). */
  amount?: number;
  /** `[start, end)` rows; the rest of the image is untouched. */
  rows?: [number, number];
  /** Stops a run still waiting in the queue. */
  signal?: AbortSignal;
};
/** Anything a camera or video frame comes from: a `VideoFrame` or `<video>` (imported without a copy), a canvas, an `ImageBitmap` or an image. */
export type GpuFrameSource = { displayWidth: number; displayHeight: number } | { videoWidth: number; videoHeight: number } | { naturalWidth: number; naturalHeight: number } | { width: number; height: number };
export type GpuFrameOptions = Omit<GpuPixelRun, 'rows'> & {
  /** The canvas to draw on (resized to the frame). It gets a WebGPU context on the graphics card, or keeps its 2D context; omit it to get the pixels back. */
  target?: { width: number; height: number; getContext(kind: string, options?: object): any } | null;
  /** Output size; defaults to the source size. Scaling is a nearest sample. Up to 8192 per side and 16 million pixels. */
  width?: number;
  height?: number;
  /** A print look after the grade and LUT: a look name or `printPixels` options. Riso, halftone, Bayer and blue noise stay on the card. */
  print?: PrintLook | PrintOptions | null;
};
export type GpuFrameResult = Readonly<{
  /** Where this frame ran. */
  backend: 'webgpu' | 'cpu';
  width: number;
  height: number;
  /** The RGBA pixels, only when no `target` was passed. */
  pixels?: Uint8ClampedArray;
}>;
export type GpuPixelProcessor = Readonly<{
  /** Where runs go now: `webgpu`, or `cpu` after WebGPU was missing, refused or lost. */
  readonly backend: 'webgpu' | 'cpu';
  /** Why the processor is on the CPU (empty on the graphics card). */
  readonly reason: string;
  /** Grade, then LUT, in place in one pass; resolves to the same array. Runs are queued in call order. */
  run<T extends Uint8ClampedArray | Uint8Array>(rgba: T, width: number, height: number, options?: GpuPixelRun): Promise<T>;
  /** `gradePixels` with the same arguments, resolved when done. */
  gradePixels<T extends Uint8ClampedArray | Uint8Array>(rgba: T, width: number, height: number, grade?: GradePreset | Partial<GradeSettings> | ResolvedGrade, options?: { seed?: number; rows?: [number, number]; signal?: AbortSignal }): Promise<T>;
  /** `applyLut` with the same arguments, resolved when done. */
  applyLut<T extends Uint8ClampedArray | Uint8Array>(rgba: T, width: number, height: number, lut: CubeLut, options?: { amount?: number; rows?: [number, number]; signal?: AbortSignal }): Promise<T>;
  /**
   * `printPixels` in place with the same settings and checks; resolves to the same array. Riso, halftone, Bayer and blue noise run on the
   * graphics card (Bayer and blue noise byte for byte, halftone within one level, riso's ink split in float32); Floyd–Steinberg runs on the CPU.
   */
  print<T extends Uint8ClampedArray | Uint8Array>(rgba: T, width: number, height: number, options?: PrintOptions, run?: { signal?: AbortSignal }): Promise<T>;
  /**
   * One camera or video frame through grade, then LUT, then print, onto `target`. On WebGPU the frame goes source → card → canvas with no
   * read-back (prints read back a 1 KB histogram; Floyd–Steinberg reads the frame back for the CPU). Queued with `run` and `print`.
   * After a fallback, a canvas already drawn by the graphics card rejects with `code: 'canvas-taken'`: pass a new canvas.
   */
  frame(source: GpuFrameSource, options?: GpuFrameOptions): Promise<GpuFrameResult>;
  /** Where a print with these settings runs now: `webgpu`, or `cpu` for Floyd–Steinberg and after a fallback. */
  printBackend(options?: PrintOptions): 'webgpu' | 'cpu';
  /** Free the graphics buffers (and the device, unless it was passed in). */
  destroy(): void;
}>;

/**
 * A grade-and-LUT processor on WebGPU (`gpu` defaults to `navigator.gpu`; pass `device` to share one) that falls back to
 * the CPU functions, with the same results to within one level per channel. `fallback: false` throws instead.
 */
export declare function createGpuPixelProcessor(options?: { gpu?: { requestAdapter(options?: object): Promise<any> } | null; device?: any; powerPreference?: 'high-performance' | 'low-power'; fallback?: boolean; signal?: AbortSignal }): Promise<GpuPixelProcessor>;
/** The shader's 128-byte settings block for one run, and its flags (1 grade, 2 LUT, 4 grain). */
export declare function gpuPixelSettings(options: { width: number; start?: number; count: number; grade?: ResolvedGrade | null; seed?: number; lut?: CubeLut | null; amount?: number }): { buffer: ArrayBuffer; flags: number };
/** The `[x, y]` workgroup grid for a pixel count, within the per-dimension dispatch limit. */
export declare function gpuPixelDispatch(count: number): [number, number];
/** The print looks `print()` runs on the graphics card; Floyd–Steinberg is serial and runs on the CPU. */
export declare const GPU_PRINT_LOOKS: readonly Exclude<PrintLook, 'floyd-steinberg'>[];
/** The WGSL for `print()`: entry points `histogram`, `cells`, `dither`, `rows`, `cols` and `halftone`. */
export declare const GPU_PRINT_SHADER: string;
export type GpuPrintPlan = {
  /** The shader's 192-byte settings block. */
  buffer: ArrayBuffer;
  /** Work-buffer size in 32-bit words: a 256-word histogram, then one word per cell or the (width + 1) × (height + 1) summed-area table. */
  words: number;
  /** Where the cell bits or the summed-area table start, in words. */
  base: number;
  /** Summed-area table words (halftone only, else 0). */
  satWords: number;
  /** Compute passes in order, with their workgroup grids. */
  passes: { entry: 'histogram' | 'cells' | 'dither' | 'rows' | 'cols' | 'halftone'; dispatch: [number, number] }[];
};
/** What `print()` hands the shader for one frame. Throws a RangeError for Floyd–Steinberg. */
export declare function gpuPrintPlan(settings: PrintSettings, width: number, height: number): GpuPrintPlan;
/** WGSL that unpacks a frame into the pixel buffer by nearest sample; `external` reads a `GPUExternalTexture`, otherwise an RGBA8 texture. */
export declare function gpuFrameShader(external?: boolean): string;
/** WGSL that draws the pixel buffer onto a WebGPU canvas with exact bytes (one full-screen triangle, premultiplied output). */
export declare const GPU_PRESENT_SHADER: string;
/** A frame source's pixel size (`VideoFrame` display size, `<video>` intrinsic size, image natural size, else width/height); 0 when it has none yet. */
export declare function frameSourceSize(source: unknown): { width: number; height: number };
