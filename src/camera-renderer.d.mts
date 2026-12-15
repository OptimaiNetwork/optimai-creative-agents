import type { AvatarLook, CameraEffect, FaceFrame, FaceRig } from './camera-runtime.mjs';
export declare function drawCameraSource(ctx: CanvasRenderingContext2D, source: CanvasImageSource, sourceWidth: number, sourceHeight: number, width: number, height: number, mirror: boolean): void;
import type { CubeLut } from './lut.mjs';
import type { GpuPixelProcessor } from './gpu-pixels.mjs';
/** The looks that change the camera's own colours (no CSS `ctx.filter`, so they look the same in every browser). */
export declare const CAMERA_LOOK_EFFECTS: readonly ['film', 'neon', 'duotone'];
/** CPU looks run on a frame of at most this many pixels (640 × 360) and are drawn back scaled. */
export declare const CAMERA_LOOK_BUDGET: number;
/** The look's colour steps at `strength` (0–1): sRGB 3×4 matrices (row-major, offsets last), clamped after each, as the CSS filters were. */
export declare function cameraLookSteps(effect: CameraEffect, strength: number): readonly (readonly number[])[];
/** Apply a look to RGBA pixels in place (alpha kept) and return them. */
export declare function applyCameraLook<T extends Uint8ClampedArray | Uint8Array>(rgba: T, effect: CameraEffect, strength: number): T;
/** The look baked into a LUT for `gpu-pixels` (strength rounded to 1/100, the last 8 cached); null when it changes nothing. */
export declare function cameraLookLut(effect: CameraEffect, strength: number, options?: { size?: number }): CubeLut | null;
/**
 * Draw the source with an effect. Film, Neon and Duotone colour the pixels themselves (on a frame within `budget` pixels),
 * or draw a `look` frame already coloured by `createCameraLookRenderer`; overlays follow.
 */
export declare function drawCameraEffect(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, effect: CameraEffect, strength: number, mirror: boolean, seconds: number, options?: { look?: CanvasImageSource | null; budget?: number }): void;
export type CameraLookRenderer = Readonly<{
  /** `webgpu` while the processor is on the graphics card, else `cpu`. */
  readonly backend: 'webgpu' | 'cpu';
  /** `drawCameraEffect`, with the look on the processor; resolves with where it ran. Keep one in flight. */
  draw(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, effect: CameraEffect, strength: number, mirror: boolean, seconds: number, options?: { signal?: AbortSignal }): Promise<{ backend: 'webgpu' | 'cpu' }>;
}>;
/** Camera looks on a shared `gpu-pixels` processor (a LUT on the card), or the exact CPU path without one. */
export declare function createCameraLookRenderer(options?: { pixels?: GpuPixelProcessor | null; budget?: number }): CameraLookRenderer;
export declare function drawFaceHalo(ctx: CanvasRenderingContext2D, frame: FaceFrame | null, mirror: boolean, seconds: number, strength: number): void;
/** Hosts inject their pinned Three module; the SDK does not fetch renderer code. */
export declare function createCameraAvatar(canvas: HTMLCanvasElement, look: AvatarLook, options: { THREE: object }): { render(rig: FaceRig): void; dispose(): void };
