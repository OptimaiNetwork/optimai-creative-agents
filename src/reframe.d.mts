import type { FocusMap } from './smart-crop.mjs';

export declare const REFRAME_ASPECTS: Readonly<{ '9:16': number; '4:5': number; '1:1': number }>;
export declare const REFRAME_DEFAULTS: Readonly<{ aspect: '9:16'; mode: 'follow'; deadZone: number; maxSpeed: number; minCutoff: number; beta: number; cutSimilarity: number; cutChange: number; fps: number }>;
export declare const REFRAME_LIMITS: Readonly<{ maxFrames: 18000; maxDeadZone: number; maxSpeed: number; compareSide: number; maxOutputSide: number }>;
export declare const REFRAME_MODES: readonly ['follow', 'hold'];

export type ReframeAspect = keyof typeof REFRAME_ASPECTS | `${number}:${number}` | number;
export type ReframeMode = (typeof REFRAME_MODES)[number];
/** A box as fractions (0–1) of the source frame. */
export type ReframeBox = { x: number; y: number; width: number; height: number };

/** One sampled frame: an RGBA thumbnail (≤ 96 px edge is plenty) and/or a focus map, faces, a subject point or a cut mark. */
export type ReframeFrame = {
    /** Seconds; defaults to index / fps. */
    time?: number;
    data?: Uint8ClampedArray | Uint8Array;
    width?: number;
    height?: number;
    focus?: FocusMap;
    faces?: readonly ReframeBox[];
    subject?: { x: number; y: number };
    /** true starts a new shot here; false forbids one. */
    cut?: boolean;
};

export type ReframeOptions = {
    aspect?: ReframeAspect;
    /** follow tracks the subject; hold keeps one crop per shot (talking heads). */
    mode?: ReframeMode;
    sourceWidth?: number;
    sourceHeight?: number;
    /** Share of the crop (0–0.45) the subject can drift from its centre before the camera moves. Default 0.1. */
    deadZone?: number;
    /** Top camera speed in crop widths (or heights) per second. Default 1.5. */
    maxSpeed?: number;
    /** One-Euro smoothing: cutoff at rest (Hz) and how fast it opens with speed. */
    minCutoff?: number;
    beta?: number;
    /** A cut needs at least `cutChange` of pixels changed and overall structure below `cutSimilarity`. */
    cutSimilarity?: number;
    cutChange?: number;
    /** Sample rate for frames without a time. Default 10. */
    fps?: number;
};

export type ReframeWindow = Readonly<ReframeBox & { time: number; target: number; cut: boolean; shot: number }>;
export type ReframePlan = Readonly<{
    aspect: number;
    mode: ReframeMode;
    axis: 'x' | 'y' | null;
    source: Readonly<{ width: number; height: number }>;
    windows: readonly ReframeWindow[];
    cuts: readonly number[];
    shots: number;
    /** Share of frame steps in which the crop moved (0–1). */
    moving: number;
}>;

/** A crop aspect (width / height) from a preset, an "a:b" string or a positive number. */
export declare function resolveReframeAspect(aspect?: ReframeAspect): number;
/** Plan a smooth, cut-aware moving crop over sampled frames. */
export declare function planReframe(frames: readonly ReframeFrame[], options?: ReframeOptions): ReframePlan;
/** The crop window at any playback time; linear between samples, never blended across a cut. */
export declare function reframeWindowAt(plan: ReframePlan, time: number): ReframeWindow;
/** Even output pixels for an export of the crop, never upscaled, long side at most `maxSide` (1920). */
export declare function reframeOutputSize(sourceWidth: number, sourceHeight: number, aspect?: ReframeAspect, options?: { maxSide?: number }): Readonly<{ width: number; height: number; crop: Readonly<{ width: number; height: number }> }>;
/** Draw a source through a window onto the canvas (or a destination box); returns the source rectangle. */
export declare function drawReframedFrame(
    ctx: { canvas?: { width: number; height: number }; drawImage(...args: any[]): void },
    source: CanvasImageSource | { videoWidth?: number; videoHeight?: number; width?: number; height?: number },
    window: ReframeBox,
    options?: { sourceWidth?: number; sourceHeight?: number; dx?: number; dy?: number; dWidth?: number; dHeight?: number },
): Readonly<ReframeBox>;
