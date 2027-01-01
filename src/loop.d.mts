import type { ReframeSampleOptions, ReframeVideo } from './reframe.mjs';

export type LoopCrossfade = 'auto' | 'always' | 'never';
export declare const LOOP_DEFAULTS: Readonly<{ minSeconds: 1; maxSeconds: 6; fps: 10; cleanSeam: 0.9; maxCrossfade: 0.6; minCrossfade: 0.15; crossfade: 'auto'; motionWeight: 0.4; tieTolerance: 0.01 }>;
export declare const LOOP_LIMITS: Readonly<{ maxFrames: 900; grid: 32; block: 4; maxSeconds: 60; maxCandidates: 5 }>;
export declare const LOOP_CROSSFADES: readonly LoopCrossfade[];
export declare const LOOP_LENGTHS: Readonly<{ short: readonly [number, number]; medium: readonly [number, number]; long: readonly [number, number] }>;
export declare const LOOP_SEAMS: Readonly<{ 'crossfade when needed': 'auto'; 'always crossfade': 'always'; 'hard cut': 'never' }>;
export declare const LOOP_SAMPLING: Readonly<{ fps: 10; maxSide: 48; maxFrames: 600; maxSeconds: 60 }>;
export type LoopLength = keyof typeof LOOP_LENGTHS;
export type LoopSeam = keyof typeof LOOP_SEAMS;

/** One sampled RGBA thumbnail; every frame of a search has the same size. */
export type LoopFrame = { time?: number; data: Uint8ClampedArray | Uint8Array | number[]; width: number; height: number };
export type LoopOptions = {
    /** Shortest loop in seconds. Default 1. */
    minSeconds?: number;
    /** Longest loop in seconds (at most 60). Default 6. */
    maxSeconds?: number;
    /** Sample rate for frames without `time`. Default 10. */
    fps?: number;
    /** 'auto' crossfades only a seam below `cleanSeam`; 'always' and 'never' force it. Default 'auto'. */
    crossfade?: LoopCrossfade;
    /** Seam score (0–1) that needs no crossfade. Default 0.9. */
    cleanSeam?: number;
    /** Longest crossfade in seconds (never more than a third of the loop). Default 0.6. */
    maxCrossfade?: number;
    /** Shortest crossfade in seconds. Default 0.15. */
    minCrossfade?: number;
    /** Share of the score from the neighbouring frames (motion continuity), 0–1. Default 0.4. */
    motionWeight?: number;
};
export type LoopCandidate = Readonly<{ start: number; end: number; period: number; score: number; seam: number; motion: number }>;
export type Loop = Readonly<{
    /** Source seconds where the loop begins and where playback jumps back. */
    start: number; end: number;
    /** `end - start`. */
    period: number;
    /** Crossfade seconds; 0 when the seam is clean. */
    crossfade: number;
    /** Output seconds of one loop: `period - crossfade`. */
    duration: number;
    needsCrossfade: boolean;
    /** Combined seam and motion score, 0–1. */
    score: number; seam: number; motion: number;
    startFrame: number; endFrame: number;
    /** Score of simply repeating every sampled frame. */
    wholeClip: number;
    /** Mean seconds between samples. */
    step: number;
    candidates: readonly LoopCandidate[];
}>;
export type LoopFrameTimes = Readonly<{ time: number; a: number; b: number | null; mix: number; toSeam: number }>;
type Context2D = { canvas?: { width: number; height: number }; drawImage(...args: any[]): void; globalAlpha?: number };
type Drawable = CanvasImageSource | { videoWidth?: number; videoHeight?: number; width?: number; height?: number };
type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;

/** Crossfade seconds a seam of `score` needs over a loop of `period` seconds (0 when clean). */
export declare function loopCrossfadeFor(score: number, period: number, options?: Pick<LoopOptions, 'cleanSeam' | 'maxCrossfade' | 'minCrossfade' | 'crossfade'>): number;
/** Score every in/out pair that fits the length window and return the best loop. */
export declare function findLoop(frames: readonly LoopFrame[], options?: LoopOptions): Loop;
/** Source times (and crossfade mix) for an output time, wrapped into the loop. */
export declare function loopFrameAt(loop: Loop, time: number): LoopFrameTimes;
/** Draw `a`, then `b` over it at `mix`, filling the canvas (cover) or fitting it (contain). */
export declare function renderLoopFrame(
    ctx: Context2D,
    frame: { a: Drawable; b?: Drawable | null; mix?: number },
    options?: { fit?: 'cover' | 'contain'; dx?: number; dy?: number; dWidth?: number; dHeight?: number; sourceWidth?: number; sourceHeight?: number },
): Readonly<{ mix: number }>;
/** The whole clip as a strip with the loop span, crossfade zones, seam line and playhead. */
export declare function drawLoopTimeline(
    ctx: Context2D & { fillRect(x: number, y: number, w: number, h: number): void; fillStyle: any; save?(): void; restore?(): void },
    loop: Loop,
    options?: { x?: number; y?: number; width?: number; height?: number; time?: number; sourceDuration?: number; track?: string; span?: string; blend?: string; seam?: string; head?: string },
): Readonly<{ span: Rect; fadeIn: Rect | null; fadeOut: Rect | null; seamX: number; headX: number }>;
/** findLoop options (`minSeconds`, `maxSeconds`, `crossfade`) from saved recipe values (`length`, `seam`). */
export declare function loopRecipeSettings(values?: { length?: string; seam?: string; crossfade?: string }): Readonly<{ minSeconds: number; maxSeconds: number; crossfade: LoopCrossfade }>;
/** A loop as a run record's `output` keeps it. */
export type LoopRunOutput = Readonly<{ kind: 'loop'; start: number; end: number; duration: number; crossfade: number; score: number }>;
/** The `output` of a loop's run record: shown beside the run, never hashed. */
export declare function loopRunOutput(loop: Loop): LoopRunOutput;
/** One plain sentence: length, in and out points, seam match and crossfade. `short`: a label such as "97% · clean cut". */
export declare function describeLoop(loop: Loop | LoopRunOutput, options?: { short?: boolean }): string;
/** Sample a loaded video (10 thumbnails a second, 48 px) and find its loop. */
export declare function planVideoLoop(video: ReframeVideo, options?: Omit<ReframeSampleOptions, 'message'> & LoopOptions): Promise<Loop>;
/** A render(frame, seconds) for exportCanvasVideo that seeks the loop's source times; `frames` is the count to export. */
export declare function createLoopRenderer(options: {
    loop: Loop; video: ReframeVideo; context: Context2D; fps?: number; repeats?: number; fit?: 'cover' | 'contain';
    scratch?: { width: number; height: number; getContext(type: '2d'): any }; signal?: AbortSignal; timeoutMs?: number;
}): Readonly<{ frames: number; render(frame: number, seconds: number): Promise<void>; close(): void }>;
