import type { FocusMap } from './smart-crop.mjs';
import type { VideoExportPlan, MediabunnyLike } from './video-export.mjs';

export declare const REFRAME_ASPECTS: Readonly<{ '9:16': number; '4:5': number; '1:1': number }>;
export declare const REFRAME_DEFAULTS: Readonly<{ aspect: '9:16'; mode: 'follow'; deadZone: number; maxSpeed: number; minCutoff: number; beta: number; cutSimilarity: number; cutChange: number; cutContrast: number; fps: number }>;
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
    /** A cut must also fall this far below the median similarity of the two samples either side (0-2). Default 0.3; 0 turns it off. */
    cutContrast?: number;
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

export declare const REFRAME_SAMPLING: Readonly<{ fps: 5; maxSide: 96; maxFrames: 600; maxSeconds: 300 }>;
export declare const REFRAME_FRAMING: Readonly<{ 'follow the subject': 'follow'; 'hold the centre': 'hold' }>;
export type ReframeFraming = keyof typeof REFRAME_FRAMING;

/** A playable video element (or anything shaped like one). */
export type ReframeVideo = EventTarget & { videoWidth: number; videoHeight: number; duration: number; currentTime: number; readyState?: number; seeking?: boolean; muted?: boolean; play?(): Promise<void> | void; pause?(): void };
export type ReframeProgress = { stage: 'analyze' | 'plan'; message: string; frame?: number; frames?: number; progress?: number };
export type ReframeSampleOptions = {
    /** Thumbnails a second (0.5–30). Default 5. */
    fps?: number;
    /** At most this many samples; longer clips are sampled less often. Default 600. */
    maxFrames?: number;
    /** Long side of each thumbnail in pixels (16–256). Default 96. */
    maxSide?: number;
    signal?: AbortSignal;
    onProgress?: (event: ReframeProgress) => void;
    /** A canvas to read pixels with; an OffscreenCanvas or a document canvas is made otherwise. */
    canvas?: { width: number; height: number; getContext(type: '2d', options?: object): any };
    /** Per-seek timeout in milliseconds. */
    timeoutMs?: number;
    /** Progress wording; default "Finding the subject". */
    message?: string;
};
export type ReframeRect = Readonly<{ x: number; y: number; width: number; height: number }>;

/** Plan settings (`aspect`, `mode`) from saved recipe values (`aspect`, `framing`). */
export declare function reframeRecipeSettings(values?: { aspect?: string; framing?: string; mode?: string }): Readonly<{ aspect: keyof typeof REFRAME_ASPECTS; mode: ReframeMode }>;
/** Mid-interval sample times for a clip, `fps` a second, at most `maxFrames`. */
export declare function reframeSampleTimes(duration: number, options?: { fps?: number; maxFrames?: number }): number[];
/** Seek a loaded video and read an RGBA thumbnail at each sample time. */
export declare function sampleReframeFrames(video: ReframeVideo, options?: ReframeSampleOptions): Promise<Array<{ time: number; data: Uint8ClampedArray; width: number; height: number }>>;
/** Sample a loaded video and plan its reframe in one call. */
export declare function planVideoReframe(video: ReframeVideo, options?: ReframeSampleOptions & ReframeOptions): Promise<ReframePlan>;
/** Draw the source with its dimmed surround and outlined crop beside the reframed result; returns the rectangles. */
export declare function drawReframeComparison(
    ctx: { canvas: { width: number; height: number }; drawImage(...args: any[]): void; fillRect(x: number, y: number, w: number, h: number): void; strokeRect(x: number, y: number, w: number, h: number): void; fillStyle: any; strokeStyle: any; lineWidth: number; save?(): void; restore?(): void },
    source: CanvasImageSource | { videoWidth?: number; videoHeight?: number; width?: number; height?: number },
    window: ReframeBox,
    options?: { background?: string; box?: string; dim?: number; padding?: number; gap?: number; lineWidth?: number; sourceWidth?: number; sourceHeight?: number },
): Readonly<{ source: ReframeRect; crop: ReframeRect; result: ReframeRect }>;
/** A render(frame, seconds) for exportCanvasVideo: seeks per frame, or plays muted in real time when `live`. */
export declare function createReframeRenderer(options: { plan: ReframePlan; video: ReframeVideo; context: { canvas?: { width: number; height: number }; drawImage(...args: any[]): void }; fps?: number; live?: boolean; signal?: AbortSignal; timeoutMs?: number }): Readonly<{ render(frame: number, seconds: number): Promise<void>; close(): void }>;
/** The export path for a reframe, the sound to pass on (or undefined) and a plain note saying whether it comes along. */
export declare function prepareReframeExport(options: { width: number; height: number; fps?: number; audio?: AudioBuffer | null; mediabunny?: MediabunnyLike | null; env?: object }): Promise<Readonly<{ probe: VideoExportPlan; audio: AudioBuffer | undefined; carried: boolean; live: boolean; note: string }>>;
