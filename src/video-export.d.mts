import type { CubeLut } from './lut.mjs';
import type { GpuFrameOptions, GpuPixelProcessor } from './gpu-pixels.mjs';
import type { ProgressEvent } from './progress.mjs';
/**
 * Video export for canvas agents: probe the best local path, encode frame by frame with WebCodecs through the
 * optional `mediabunny` peer, or record in real time with MediaRecorder using the honest-recording helpers.
 */
export declare const VIDEO_EXPORT_LIMITS: Readonly<{ maximumSeconds: 300; maximumInputBytes: number; maximumOutputBytes: number; maximumSide: 4096; maximumFps: 120; setupTimeoutMs: 15000; seekTimeoutMs: 5000 }>;
export declare const RECORDER_VIDEO_TYPES: readonly string[];
export type VideoContainer = 'mp4' | 'webm';
/** mediabunny codec names the WebCodecs path uses. */
export type ExportVideoCodec = 'avc' | 'vp9' | 'vp8' | 'av1' | 'hevc';
export type ExportAudioCodec = 'aac' | 'opus';
export type VideoExportFormat = Readonly<{ container: VideoContainer; mime: string; extension: VideoContainer; video: readonly ExportVideoCodec[]; audio: readonly ExportAudioCodec[] }>;
export declare const VIDEO_EXPORT_FORMATS: Readonly<Record<VideoContainer, VideoExportFormat>>;
export type VideoExportErrorCode = 'setup-timeout' | 'source-unavailable' | 'source-too-large' | 'source-empty' | 'media-error' | 'media-timeout' | 'seek-error' | 'seek-timeout' | 'muxer-missing' | 'encoder-failed' | 'output-too-large' | 'recorder-missing' | 'recorder-failed' | 'audio-missing' | 'finish-failed' | 'finish-too-slow' | 'unsupported';
/** An export failure with a stable `code`; `message` is a plain English default a host may replace. */
export declare class VideoExportError extends Error {
  constructor(code: VideoExportErrorCode, message: string);
  readonly code: VideoExportErrorCode;
}
/** Injectable timers (for tests or hosts with their own clock). */
export type ExportTimers = { setTimeout: (callback: () => void, ms: number) => unknown; clearTimeout: (id: any) => void; /** Milliseconds clock used by the recorder's frame pacing; default `performance.now`. */ now?: () => number };

export declare function chooseRecorderType(supports: (mime: string) => boolean, options?: { audio?: boolean; container?: VideoContainer }): string | null;
export declare function checkExportDuration(seconds: number, options?: { maximumSeconds?: number }): null | 'unreadable' | 'too-long';
export declare function exportFrameCount(seconds: number, fps?: number): number;
export declare function videoExtension(mime: string): VideoContainer;
export declare function videoExportFilename(title: string, mime: string, options?: { fallback?: string; suffix?: string }): string;
export declare function waitForExportSetup<T>(start: () => T | PromiseLike<T>, options?: { signal?: AbortSignal; timeoutMs?: number; message?: string; timers?: ExportTimers }): Promise<T>;
export declare function readMediaForExport(source: string | Response, options?: { signal?: AbortSignal; maxBytes?: number; fetch?: typeof fetch; type?: string }): Promise<Blob>;
/** The parts of an `HTMLMediaElement` the wait helpers touch. */
export type ExportMedia = Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & { readyState?: number; currentTime: number; seeking?: boolean; preload?: string; load?: () => void };
export declare function waitMediaReady(media: ExportMedia, options?: { signal?: AbortSignal; timeoutMs?: number; timers?: ExportTimers }): Promise<void>;
export declare function rewindMedia(media: ExportMedia, options?: { signal?: AbortSignal; timeoutMs?: number; timers?: ExportTimers }): Promise<void>;
/** Seek to `time` seconds and wait for the real `seeked` event (rejects with code `seek-error` or `seek-timeout`). */
export declare function seekMedia(media: ExportMedia, time: number, options?: { signal?: AbortSignal; timeoutMs?: number; timers?: ExportTimers }): Promise<void>;
/** The file's sound as an AudioBuffer, or null when it has none this browser can decode. Nothing plays. */
export declare function decodeMediaAudio(source: Blob, options?: { signal?: AbortSignal; maxBytes?: number; env?: { OfflineAudioContext?: unknown } }): Promise<AudioBuffer | null>;
export declare function saveBlob(blob: Blob, filename: string, options?: { document?: Document; URL?: { createObjectURL(blob: Blob): string; revokeObjectURL(url: string): void }; revokeAfterMs?: number; timers?: ExportTimers }): void;

/** The subset of the `mediabunny` module the SDK uses; pass the module itself (`await import('mediabunny')`). */
export type MediabunnyLike = {
  Output: new (options: { format: unknown; target: unknown }) => { state: string; target: { buffer: ArrayBuffer | null }; addVideoTrack(source: unknown, metadata?: { frameRate?: number }): unknown; addAudioTrack(source: unknown): unknown; start(): Promise<void>; finalize(): Promise<void>; cancel(): Promise<void> };
  BufferTarget: new () => unknown;
  Mp4OutputFormat: new () => unknown;
  WebMOutputFormat: new () => unknown;
  CanvasSource: new (canvas: HTMLCanvasElement | OffscreenCanvas, config: { codec: string; bitrate?: unknown; keyFrameInterval?: number }) => { add(timestamp: number, duration?: number): Promise<void> };
  AudioBufferSource?: new (config: { codec: string; bitrate?: unknown }) => { add(buffer: AudioBuffer): Promise<void> };
  canEncodeVideo?: (codec: any, options?: object) => Promise<boolean>;
  canEncodeAudio?: (codec: any, options?: object) => Promise<boolean>;
};
export type VideoExportPlan = Readonly<{
  engine: 'webcodecs' | 'recorder' | 'none';
  container: VideoContainer | null; mime: string | null; extension: VideoContainer | null;
  videoCodec: ExportVideoCodec | null; audioCodec: ExportAudioCodec | null;
  /** The real-time MediaRecorder fallback, even when WebCodecs wins. */
  recorderType: string | null;
  /** Why WebCodecs was not chosen, else null. */
  reason: null | 'muxer-missing' | 'webcodecs-missing' | 'codec-missing';
}>;
export declare function probeVideoExport(options?: { width?: number; height?: number; fps?: number; audio?: boolean; format?: 'auto' | VideoContainer; bitrate?: number; mediabunny?: MediabunnyLike | null; env?: object }): Promise<VideoExportPlan>;
/** Colour or print every exported frame, in the order grade → LUT → print. An empty finish changes nothing. */
export type VideoFinish = Pick<GpuFrameOptions, 'grade' | 'print' | 'seed'> & {
  /** From `parseCubeLut`, `createLut` or `filmLut`. */
  lut?: CubeLut | null;
  /** LUT mix, 0–1 (1). */
  amount?: number;
  /** A shared `createGpuPixelProcessor` result; without one, the export makes its own and frees it. */
  pixels?: GpuPixelProcessor | null;
  /** Draw what must stay sharp, such as words, on each finished frame. May run more than once for a frame. */
  overlay?: ((ctx: CanvasRenderingContext2D, frame: number, seconds: number) => void | Promise<void>) | null;
};
export type VideoFinisher = Readonly<{
  /** The finished frame, on a 2D canvas the size of the source. */
  canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly backend: 'webgpu' | 'cpu';
  /** Finish what is on the source canvas now; the frame number and time go to `overlay` (0 by default). */
  apply(frame?: number, seconds?: number): Promise<void>;
  close(): void;
}>;
/** The finish step on its own, for a host with its own encoder; null when the finish changes nothing. */
export declare function createVideoFinisher(canvas: HTMLCanvasElement | OffscreenCanvas, finish?: VideoFinish | null, options?: { signal?: AbortSignal; createCanvas?: (width: number, height: number) => HTMLCanvasElement | OffscreenCanvas }): Promise<VideoFinisher | null>;
export type LiveFinisher = Readonly<{
  /** The latest finished frame, on a 2D canvas. */
  canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly backend: 'webgpu' | 'cpu';
  /** Frames finished since setup. */
  readonly frames: number;
  /** Frames skipped because the one before was still being finished. */
  readonly dropped: number;
  /** The stream to record; `draw` pushes each finished frame to it. Call it once. */
  captureStream(): MediaStream;
  /** Render, finish and push one frame. False when it was skipped or the finisher is closed. */
  draw(seconds?: number): Promise<boolean>;
  /** Release both canvases, after the frame in progress. */
  close(): void;
}>;
/** Finish a live drawing loop while MediaRecorder films it; rejects with `finish-too-slow` before recording, null when the finish changes nothing. */
export declare function createLiveFinisher(options: {
  width: number;
  height: number;
  fps?: number;
  /** Draw the picture. Leave words to `finish.overlay`. Frame 0 is drawn once more, for timing. */
  render: (ctx: CanvasRenderingContext2D, frame: number, seconds: number) => void | Promise<void>;
  finish?: VideoFinish | null;
  /** Cancels setup, and later closes the finisher. */
  signal?: AbortSignal;
  timers?: ExportTimers;
  createCanvas?: (width: number, height: number) => HTMLCanvasElement | OffscreenCanvas;
}): Promise<LiveFinisher | null>;
export type EncodedVideo = Readonly<{ engine: 'webcodecs'; blob: Blob; mime: string; container: VideoContainer; extension: VideoContainer; videoCodec: ExportVideoCodec; audioCodec: ExportAudioCodec | null; frames: number; fps: number; duration: number; bytes: number }>;
export declare function encodeCanvasVideo(options: {
  mediabunny: MediabunnyLike;
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Draw frame N at `seconds` onto the canvas. */
  render: (frame: number, seconds: number) => void | Promise<void>;
  frames: number;
  fps?: number;
  audio?: AudioBuffer | null;
  format?: VideoContainer;
  videoCodec?: ExportVideoCodec;
  audioCodec?: ExportAudioCodec;
  bitrate?: number;
  audioBitrate?: number;
  keyFrameSeconds?: number;
  signal?: AbortSignal;
  onProgress?: (event: ProgressEvent) => void;
  maxBytes?: number;
  /** Applied to every frame after `render`, on the graphics card where WebGPU works. */
  finish?: VideoFinish | null;
}): Promise<EncodedVideo>;
export type RecordedVideo = Readonly<{ engine: 'recorder'; blob: Blob; mime: string; container: VideoContainer; extension: VideoContainer; videoCodec: null; audioCodec: null; frames: number; fps: number; duration: number; bytes: number }>;
export type CanvasVideoOptions = {
  canvas: HTMLCanvasElement;
  /** Draw frame N at `seconds` onto the canvas. */
  render: (frame: number, seconds: number) => void | Promise<void>;
  frames: number;
  fps?: number;
  /** Soundtrack laid from 0 s. */
  audio?: AudioBuffer | null;
  bitrate?: number;
  signal?: AbortSignal;
  onProgress?: (event: ProgressEvent) => void;
  maxBytes?: number;
  /** Applied to every frame after `render`, on the graphics card where WebGPU works. */
  finish?: VideoFinish | null;
};
/** Real-time MediaRecorder fallback with the same render contract; the tab must stay visible. */
export declare function recordCanvasVideo(options: CanvasVideoOptions & {
  /** Recorder MIME type; default the best `chooseRecorderType` result. */
  mimeType?: string;
  /** Live audio tracks to record alongside (instead of, or as well as, `audio`). */
  audioTracks?: MediaStreamTrack[];
  env?: object;
  timers?: ExportTimers;
}): Promise<RecordedVideo>;
/** Export on the path `probeVideoExport` chose; a mid-way WebCodecs failure restarts once on the recorder unless `fallback` is false. */
export declare function exportCanvasVideo(options: CanvasVideoOptions & {
  probe: VideoExportPlan;
  mediabunny?: MediabunnyLike | null;
  fallback?: boolean;
  audioBitrate?: number;
  keyFrameSeconds?: number;
  env?: object;
  timers?: ExportTimers;
}): Promise<EncodedVideo | RecordedVideo>;
