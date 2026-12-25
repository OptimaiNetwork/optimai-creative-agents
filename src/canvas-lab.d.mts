import type { ProgressEvent } from './progress.mjs';
import type { SafeZone } from './safe-zone.mjs';
import type { TextPosition, TextScrim, TitlePlacement } from './text-placement.mjs';
import type { GlitchEffect } from './glitch.mjs';
import type { PrintDot, PrintLook, RisoInkPair } from './print.mjs';
import type { GpuPixelProcessor } from './gpu-pixels.mjs';
import type { InkVision, PaletteDistinct } from './color-vision.mjs';
import type { Palette, PaletteSort } from './palette.mjs';
import type { TransitionDirection, TransitionPace, TransitionStyle } from './transition.mjs';
/** What Transition Lab drew; `requested` is set when a canvas without pixel reads fell back to a dissolve. */
export type DrawnTransition = { style: TransitionStyle; requested?: TransitionStyle; direction: TransitionDirection; pace: TransitionPace; /** Eased progress of the exported frame, 0–1. */ progress: number };
/** The whole move as one PNG of evenly spaced frames; `frames` holds each frame's time in percent. */
export type TransitionStrip = { blob: Blob; width: number; height: number; frames: number[] };
/** What Glitch Cut drew: `pixels` is the full seeded glitch; `bands` the seeded band shifts only, where a canvas cannot read pixels. */
export type DrawnGlitch = { effect: GlitchEffect; seed: number; amount: number; engine: 'pixels' | 'bands' };
/** What Print Shop drew: `inks` for a riso duotone, `ink` for the one-color looks; `angle`/`dot` for halftone when not 45° and round; `misregister` when a riso register was chosen. */
export type DrawnPrint = { look: PrintLook; scale: number; amount: number; seed: number; inks?: [string, string]; ink?: string; paper: string; angle?: number; dot?: PrintDot; misregister?: number };
export type PrintRegister = 'natural' | 'exact' | '1 px' | '2 px' | '3 px' | '4 px';
/** Riso register names and the misregistration in pixels each prints (`null`: the seeded, width-scaled default). */
export declare const PRINT_REGISTERS: Readonly<Record<PrintRegister, number | null>>;
export const CANVAS_LAB_AGENTS: Readonly<Record<string, string>>;
/** Merge template defaults with explicit recipe values and normalize legacy aliases. */
export function canvasLabRecipeSettings(templateId: string, values?: Record<string, string | number>): ReturnType<typeof canvasLabSettings>;
/** Engine settings (a run record's, say) back to v1 recipe `values`, plus engine-only `extra` settings that differ from the template defaults. */
export function canvasLabRecipeValues(templateId: string, settings?: Record<string, unknown>): { values: Record<string, string | number>; extra: Record<string, string | number> };
export function canvasLabSettings(operation: string, values?: Record<string, string | number>): { operation: string; title: string; color: string; layout: string; ratio: string; treatment: string; amount: number; mix: number; crop: 'smart' | 'center'; ink: 'readable' | 'image' | 'exact'; position: TextPosition; scrim: 'auto' | 'off'; /** Poster and letter only, when not `none`. */ safeZone?: SafeZone; transition: TransitionStyle; direction: TransitionDirection; pace: TransitionPace; effect: GlitchEffect; seed: number; look: PrintLook; inks: RisoInkPair; scale: number; sort: PaletteSort; count: number; frames: number; /** Print only, when not the default `#f4efe6`. */ paper?: string; /** Print only, when not 45. */ angle?: number; /** Print only, when not `round`. */ dot?: PrintDot; /** Print only, when not `natural`. */ register?: PrintRegister };
/** The fourth argument is an AbortSignal or `{ signal, onProgress }`; progress stages are prepare → render → frame (transition strip) → export → ready. */
export function runCanvasLab(operation: string, files?: File[], values?: Record<string, string | number>, options?: AbortSignal | { signal?: AbortSignal; onProgress?: (event: ProgressEvent) => void; /** A `createGpuPixelProcessor` result: Print Lab's riso, halftone, Bayer and blue-noise looks run on the graphics card. */ pixels?: GpuPixelProcessor | null }): Promise<{blob: Blob; width: number; height: number; filename: string; /** Title color actually drawn (poster and letter). */ ink?: string; /** Title lines as drawn (poster and letter). */ lines?: string[]; /** Where the title block was drawn (poster and letter). */ placement?: TitlePlacement; /** Scrim drawn behind the title, or null (poster and letter). */ scrim?: TextScrim | null; /** Whether the drawn title keeps reading with a colour vision deficiency; absent when pixels cannot be read (poster and letter). */ inkVision?: InkVision; /** Transition drawn (transition only). */ transition?: DrawnTransition; /** Preview strip, or null when `frames` is 0 or pixels cannot be read (transition only). */ strip?: TransitionStrip | null; /** Glitch drawn, with the seed that reproduces it (glitch only). */ glitch?: DrawnGlitch; /** Print drawn, with the seed that reproduces its grain (print only). */ print?: DrawnPrint; /** Where the print ran when a pixel processor was passed: `webgpu`, or `cpu` for error diffusion and after a fallback (print only). */ pixelBackend?: 'webgpu' | 'cpu'; /** Named swatches and roles pulled from the whole photo; pass it to `paletteFiles` for CSS, JSON, ASE and GPL (palette only). */ palette?: Palette; /** Swatches that fall together with a colour vision deficiency (palette only). */ paletteVision?: PaletteDistinct}>;
/** A Transition Lab clip ready for frame-by-frame export. */
export type TransitionClip = Readonly<{
  canvas: HTMLCanvasElement; width: number; height: number; seconds: number;
  /** Style drawn; `dissolve` when the canvas cannot read pixels. */
  style: TransitionStyle; direction: TransitionDirection; pace: TransitionPace;
  /** Draw frame `index` of a `frames`-long clip (frame 0 is the first shot, the last frame the second). */
  draw(index: number, frames: number): void;
  /** Release the images and the canvas. */
  close(): void;
}>;
/** Open two shots with Transition Lab's crop and style and return a clip to render with `exportCanvasVideo`. */
export function createTransitionClip(files: File[], values?: Record<string, string | number>, options?: { width?: number; seconds?: number; hold?: number; signal?: AbortSignal; onProgress?: (event: ProgressEvent) => void }): Promise<TransitionClip>;
