import { normalizeProgress } from './progress.mjs';
/**
 * Video export for canvas agents. `probeVideoExport` picks the best local path for a size and frame rate: WebCodecs
 * through the optional `mediabunny` peer (MP4 or WebM, faster than real time, frame-exact, works in a hidden tab) or
 * the browser's MediaRecorder (real time, WebM or MP4). `encodeCanvasVideo` renders frames one by one into a file;
 * the recorder helpers (`chooseRecorderType`, `readMediaForExport`, `waitMediaReady`, `rewindMedia`,
 * `waitForExportSetup`) keep a real-time recording honest: bounded input, a real seek to the start, setup that can
 * be cancelled or time out. Errors carry a `code` so a host can word them itself. No dependencies; the peer is
 * passed in by the host, never imported here. A `finish` (grade, LUT, print look) loads `gpu-pixels` only when used.
 */
export const VIDEO_EXPORT_LIMITS = Object.freeze({ maximumSeconds: 300, maximumInputBytes: 64 * 1024 * 1024, maximumOutputBytes: 128 * 1024 * 1024, maximumSide: 4096, maximumFps: 120, setupTimeoutMs: 15_000, seekTimeoutMs: 5_000 });
/** Recorder MIME types, best first: WebM with VP9 or VP8 and Opus, then MP4, then any WebM. */
export const RECORDER_VIDEO_TYPES = Object.freeze(['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm']);
const SILENT_RECORDER_TYPES = Object.freeze(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4', 'video/webm']);
/** Containers the WebCodecs path writes, with codecs in preference order (mediabunny codec names). */
export const VIDEO_EXPORT_FORMATS = Object.freeze({
  mp4: Object.freeze({ container: 'mp4', mime: 'video/mp4', extension: 'mp4', video: Object.freeze(['avc', 'vp9', 'av1', 'hevc']), audio: Object.freeze(['aac', 'opus']) }),
  webm: Object.freeze({ container: 'webm', mime: 'video/webm', extension: 'webm', video: Object.freeze(['vp9', 'vp8', 'av1']), audio: Object.freeze(['opus']) }),
});
// WebCodecs strings used only when the peer's own probe is missing: H.264 High 4.0, VP9 profile 0 level 4, AV1 main 4.0, HEVC main.
const VIDEO_STRINGS = Object.freeze({ avc: 'avc1.640028', vp9: 'vp09.00.40.08', vp8: 'vp8', av1: 'av01.0.08M.08', hevc: 'hvc1.1.6.L120.B0' });
const AUDIO_STRINGS = Object.freeze({ aac: 'mp4a.40.2', opus: 'opus' });
const SAMPLE_RATE = 48_000, CHANNELS = 2;

/** An export failure a host can word itself: `code` is stable, `message` is a plain English default. */
export class VideoExportError extends Error {
  constructor(code, message) { super(message); this.name = 'VideoExportError'; this.code = code; }
}
const fail = (code, message) => new VideoExportError(code, message);
const aborted = () => new DOMException('Export canceled.', 'AbortError');
const fn = value => typeof value === 'function';
// Always call the timer functions on their owner: `clock().set(...)` with a bare browser setTimeout throws "Illegal invocation".
const clock = timers => ({ set: (fn, ms) => timers?.setTimeout ? timers.setTimeout(fn, ms) : globalThis.setTimeout(fn, ms), clear: id => timers?.clearTimeout ? timers.clearTimeout(id) : globalThis.clearTimeout(id) });

/** The first recorder type the browser supports (`supports` is usually `MediaRecorder.isTypeSupported`), or null. */
export function chooseRecorderType(supports, { audio = true, container } = {}) {
  for (const mime of audio ? RECORDER_VIDEO_TYPES : SILENT_RECORDER_TYPES) {
    if (container && !mime.startsWith(`video/${container}`)) continue;
    try { if (supports(mime)) return mime; } catch { /* An encoder that throws is treated as missing. */ }
  }
  return null;
}
/** Null when a source duration can be exported, else `'unreadable'` (NaN, Infinity, ≤ 0) or `'too-long'`. */
export function checkExportDuration(seconds, { maximumSeconds = VIDEO_EXPORT_LIMITS.maximumSeconds } = {}) {
  return !Number.isFinite(seconds) || seconds <= 0 ? 'unreadable' : seconds > maximumSeconds ? 'too-long' : null;
}
/** Frames needed to cover `seconds` at `fps` (at least one). */
export function exportFrameCount(seconds, fps = 30) {
  if (!Number.isFinite(seconds) || seconds <= 0 || !Number.isFinite(fps) || fps <= 0) throw new RangeError('Duration and frame rate must be positive.');
  return Math.max(1, Math.ceil(seconds * fps - 1e-9));
}
/** File extension for a video MIME type (`mp4` or `webm`). */
export const videoExtension = mime => String(mime).toLowerCase().startsWith('video/mp4') ? 'mp4' : 'webm';
/** A safe download name: control and path characters removed, spaces collapsed, at most 100 characters before the suffix. */
export function videoExportFilename(title, mime, { fallback = 'Creative Agents', suffix = '' } = {}) {
  const clean = value => String(value ?? '').normalize('NFKC').replace(/[\p{Cc}<>:"/\\|?*]/gu, '').replace(/\s+/g, ' ').trim();
  return `${clean(title).slice(0, 100).trim() || clean(fallback) || 'export'}${clean(suffix) ? ` ${clean(suffix)}` : ''}.${videoExtension(mime)}`;
}

/** Wait for a browser promise that may never settle (`resume()`, `play()`), with cancel and a timeout. */
export function waitForExportSetup(start, { signal, timeoutMs = VIDEO_EXPORT_LIMITS.setupTimeoutMs, message = 'Export setup took too long.', timers } = {}) {
  if (signal?.aborted) return Promise.reject(aborted());
  const { set, clear } = clock(timers);
  return new Promise((resolve, reject) => {
    let settled = false, timer;
    const finish = complete => { if (settled) return; settled = true; clear(timer); signal?.removeEventListener('abort', canceled); complete(); };
    const canceled = () => finish(() => reject(aborted()));
    timer = set(() => finish(() => reject(fail('setup-timeout', message))), timeoutMs);
    signal?.addEventListener('abort', canceled, { once: true });
    try { Promise.resolve(start()).then(value => finish(() => resolve(value)), cause => finish(() => reject(cause))); }
    catch (cause) { finish(() => reject(cause)); }
  });
}

/** Read a whole source (URL or `Response`) into a Blob with a byte cap, so a recording never starts from a partial stream. */
export async function readMediaForExport(source, { signal, maxBytes = VIDEO_EXPORT_LIMITS.maximumInputBytes, fetch: get = globalThis.fetch, type = 'application/octet-stream' } = {}) {
  if (signal?.aborted) throw aborted();
  const response = typeof source === 'string' ? await get(source, { signal }) : source;
  if (!response?.ok || !response.body) throw fail('source-unavailable', 'The source could not be read in full.');
  const tooLarge = () => fail('source-too-large', `Choose a source smaller than ${Math.round(maxBytes / 1048576)} MB.`);
  if (Number(response.headers?.get?.('content-length')) > maxBytes) { await response.body.cancel?.().catch?.(() => {}); throw tooLarge(); }
  const reader = response.body.getReader(), chunks = []; let bytes = 0;
  try {
    for (;;) {
      if (signal?.aborted) throw aborted();
      const { done, value } = await reader.read(); if (done) break;
      bytes += value.byteLength; if (bytes > maxBytes) throw tooLarge();
      chunks.push(value);
    }
    if (!bytes) throw fail('source-empty', 'The source is empty.');
    return new Blob(chunks, { type: response.headers?.get?.('content-type') || type });
  } catch (cause) { await reader.cancel().catch(() => {}); throw cause; }
  finally { reader.releaseLock?.(); }
}

function mediaWait(media, { signal, timeoutMs, timers, ready, done, start, failCode, timeoutCode, failMessage, timeoutMessage }) {
  if (signal?.aborted) return Promise.reject(aborted());
  if (ready()) return Promise.resolve();
  const { set, clear } = clock(timers);
  return new Promise((resolve, reject) => {
    let timer;
    const finish = cause => { clear(timer); media.removeEventListener(done, ok); media.removeEventListener('error', bad); signal?.removeEventListener('abort', canceled); cause ? reject(cause) : resolve(); };
    const ok = () => finish(), bad = () => finish(fail(failCode, failMessage)), canceled = () => finish(aborted());
    timer = set(() => finish(fail(timeoutCode, timeoutMessage)), timeoutMs);
    media.addEventListener(done, ok, { once: true }); media.addEventListener('error', bad, { once: true });
    signal?.addEventListener('abort', canceled, { once: true });
    try { start(); } catch { bad(); }
  });
}
/** Resolve once a media element can play through its start (`readyState ≥ 3`), loading it if needed. */
export const waitMediaReady = (media, { signal, timeoutMs = VIDEO_EXPORT_LIMITS.setupTimeoutMs, timers } = {}) => mediaWait(media, {
  signal, timeoutMs, timers, ready: () => media.readyState >= 3, done: 'canplay', start: () => { media.preload = 'auto'; media.load(); },
  failCode: 'media-error', failMessage: 'The media could not prepare for a complete export.', timeoutCode: 'media-timeout', timeoutMessage: 'The media took too long to prepare.',
});
/** Seek to 0 and wait for the real `seeked` event, so an export always starts at the beginning. */
export const rewindMedia = (media, { signal, timeoutMs = VIDEO_EXPORT_LIMITS.seekTimeoutMs, timers } = {}) => mediaWait(media, {
  signal, timeoutMs, timers, ready: () => media.currentTime === 0 && !media.seeking, done: 'seeked', start: () => { media.currentTime = 0; },
  failCode: 'seek-error', failMessage: 'The media could not return to its beginning.', timeoutCode: 'seek-timeout', timeoutMessage: 'The media could not seek in time.',
});

/** Seek to `time` seconds and wait for the real `seeked` event; returns at once when the media is already there. */
export const seekMedia = (media, time, { signal, timeoutMs = VIDEO_EXPORT_LIMITS.seekTimeoutMs, timers } = {}) => {
  if (!Number.isFinite(time) || time < 0) return Promise.reject(new RangeError('Seek time must be a non-negative number of seconds.'));
  return mediaWait(media, {
    signal, timeoutMs, timers, ready: () => Math.abs(media.currentTime - time) < 1e-4 && !media.seeking && media.readyState >= 2, done: 'seeked', start: () => { media.currentTime = time; },
    failCode: 'seek-error', failMessage: 'The media could not seek to that moment.', timeoutCode: 'seek-timeout', timeoutMessage: 'The media could not seek in time.',
  });
};

/**
 * The sound of a video or audio file as an `AudioBuffer` for an export soundtrack, or `null` when the file has no
 * sound this browser can decode (a silent clip is not an error). Uses `OfflineAudioContext`, so nothing plays.
 */
export async function decodeMediaAudio(source, { signal, maxBytes = VIDEO_EXPORT_LIMITS.maximumInputBytes, env = globalThis } = {}) {
  if (signal?.aborted) throw aborted();
  if (!fn(env.OfflineAudioContext) || !fn(source?.arrayBuffer)) return null;
  if (Number.isFinite(source.size) && source.size > maxBytes) throw fail('source-too-large', 'This file is larger than the export limit.');
  const bytes = await source.arrayBuffer();
  if (signal?.aborted) throw aborted();
  try {
    const audio = await new env.OfflineAudioContext(CHANNELS, 1, SAMPLE_RATE).decodeAudioData(bytes);
    if (signal?.aborted) throw aborted();
    return audio?.length > 0 && audio.duration > 0 ? audio : null;
  } catch (cause) { if (cause?.name === 'AbortError') throw cause; return null; }
}

/** Offer a Blob as a download; the object URL is revoked after `revokeAfterMs`. */
export function saveBlob(blob, filename, { document: doc = globalThis.document, URL: urls = globalThis.URL, revokeAfterMs = 30_000, timers } = {}) {
  const url = urls.createObjectURL(blob), link = doc.createElement('a');
  link.href = url; link.download = filename; link.rel = 'noopener'; link.click();
  clock(timers).set(() => urls.revokeObjectURL(url), revokeAfterMs);
}

function size({ width = 1280, height = 720, fps = 30 }) {
  const side = value => Number.isInteger(value) && value >= 2 && value <= VIDEO_EXPORT_LIMITS.maximumSide && value % 2 === 0;
  if (!side(width) || !side(height)) throw new RangeError(`Video sides must be even integers from 2 to ${VIDEO_EXPORT_LIMITS.maximumSide}.`);
  if (!Number.isFinite(fps) || fps <= 0 || fps > VIDEO_EXPORT_LIMITS.maximumFps) throw new RangeError(`Frame rate must be above 0 and at most ${VIDEO_EXPORT_LIMITS.maximumFps}.`);
  return { width, height, fps };
}
const muxer = mb => !!mb && ['Output', 'BufferTarget', 'CanvasSource', 'Mp4OutputFormat', 'WebMOutputFormat'].every(name => fn(mb[name]));
async function firstEncodable(codecs, check) {
  for (const codec of codecs) { try { if (await check(codec)) return codec; } catch { /* Next codec. */ } }
  return null;
}
const defaultBitrate = (width, height, fps) => Math.round(Math.min(40e6, Math.max(1e6, width * height * fps * 0.1)));

/**
 * Which export path works here. Resolves to `{ engine: 'webcodecs' | 'recorder' | 'none', container, mime, extension,
 * videoCodec, audioCodec, recorderType, reason }`; `recorderType` is the real-time fallback even when WebCodecs wins,
 * and `reason` says why WebCodecs was not used (`muxer-missing`, `webcodecs-missing`, `codec-missing`), else null.
 */
export async function probeVideoExport({ width, height, fps, audio = true, format = 'auto', bitrate, mediabunny, env = globalThis } = {}) {
  ({ width, height, fps } = size({ width, height, fps }));
  if (!['auto', 'mp4', 'webm'].includes(format)) throw new RangeError('format must be auto, mp4 or webm.');
  const formats = format === 'auto' ? ['mp4', 'webm'] : [format], rate = bitrate ?? defaultBitrate(width, height, fps);
  let recorderType = null;
  try { if (fn(env.MediaRecorder?.isTypeSupported)) recorderType = chooseRecorderType(type => env.MediaRecorder.isTypeSupported(type), { audio, container: format === 'auto' ? undefined : format }); } catch { recorderType = null; }
  let reason = null;
  if (!fn(env.VideoEncoder) || !fn(env.VideoFrame) || (audio && !fn(env.AudioEncoder))) reason = 'webcodecs-missing';
  else if (!muxer(mediabunny) || (audio && !fn(mediabunny.AudioBufferSource))) reason = 'muxer-missing';
  else {
    const video = codec => fn(mediabunny.canEncodeVideo) ? mediabunny.canEncodeVideo(codec, { width, height, bitrate: rate, frameRate: fps })
      : env.VideoEncoder.isConfigSupported({ codec: VIDEO_STRINGS[codec], width, height, bitrate: rate, framerate: fps }).then(result => !!result?.supported);
    const sound = codec => fn(mediabunny.canEncodeAudio) ? mediabunny.canEncodeAudio(codec, { numberOfChannels: CHANNELS, sampleRate: SAMPLE_RATE })
      : env.AudioEncoder.isConfigSupported({ codec: AUDIO_STRINGS[codec], numberOfChannels: CHANNELS, sampleRate: SAMPLE_RATE, bitrate: 128_000 }).then(result => !!result?.supported);
    for (const id of formats) {
      const spec = VIDEO_EXPORT_FORMATS[id], videoCodec = await firstEncodable(spec.video, video);
      const audioCodec = videoCodec && audio ? await firstEncodable(spec.audio, sound) : null;
      if (videoCodec && (!audio || audioCodec)) return Object.freeze({ engine: 'webcodecs', container: id, mime: spec.mime, extension: spec.extension, videoCodec, audioCodec, recorderType, reason: null });
    }
    reason = 'codec-missing';
  }
  if (recorderType) return Object.freeze({ engine: 'recorder', container: videoExtension(recorderType), mime: recorderType, extension: videoExtension(recorderType), videoCodec: null, audioCodec: null, recorderType, reason });
  return Object.freeze({ engine: 'none', container: null, mime: null, extension: null, videoCodec: null, audioCodec: null, recorderType: null, reason });
}

/**
 * Render `frames` canvas frames one by one and encode them to MP4 or WebM with the host's `mediabunny` module.
 * `render(frame, seconds)` draws frame N (it may be async); `audio` is an optional `AudioBuffer` laid from 0 s.
 * Progress follows the shared contract (`prepare` → `frame` N of M → `export`). Cancelling or any failure cancels the
 * output, so a partial file is never returned. `finish` (`{ grade, lut, amount, print, seed, pixels }`) colours or prints
 * every frame after `render`, on the graphics card where WebGPU works, without touching `canvas`; its `overlay(ctx, frame, seconds)`
 * then draws what must stay sharp, such as words, on top.
 */
export async function encodeCanvasVideo({ mediabunny: mb, canvas, render, frames, fps = 30, audio, format = 'mp4', videoCodec, audioCodec, bitrate, audioBitrate = 192_000, keyFrameSeconds = 2, signal, onProgress, maxBytes = VIDEO_EXPORT_LIMITS.maximumOutputBytes, finish } = {}) {
  if (!muxer(mb)) throw fail('muxer-missing', 'Pass the mediabunny module to encode with WebCodecs.');
  if (!canvas || !fn(render)) throw new TypeError('encodeCanvasVideo needs a canvas and a render(frame, seconds) function.');
  const spec = VIDEO_EXPORT_FORMATS[format]; if (!spec) throw new RangeError('format must be mp4 or webm.');
  ({ fps } = size({ width: canvas.width, height: canvas.height, fps }));
  if (!Number.isInteger(frames) || frames < 1 || frames / fps > VIDEO_EXPORT_LIMITS.maximumSeconds) throw new RangeError(`frames must be a positive integer covering at most ${VIDEO_EXPORT_LIMITS.maximumSeconds} seconds.`);
  const video = videoCodec ?? spec.video[0], sound = audio ? audioCodec ?? spec.audio[0] : null;
  if (!spec.video.includes(video) || (sound && !spec.audio.includes(sound))) throw new RangeError(`${spec.container} cannot carry ${sound && !spec.audio.includes(sound) ? sound : video}.`);
  if (audio && !fn(mb.AudioBufferSource)) throw fail('muxer-missing', 'This mediabunny build has no AudioBufferSource.');
  finishSettings(finish);
  const progress = event => { try { onProgress?.(normalizeProgress(event)); } catch { /* A host callback never breaks an export. */ } };
  if (signal?.aborted) throw aborted();
  progress({ stage: 'prepare' });
  const output = new mb.Output({ format: format === 'mp4' ? new mb.Mp4OutputFormat() : new mb.WebMOutputFormat(), target: new mb.BufferTarget() });
  let finisher = null;
  try {
    finisher = await createVideoFinisher(canvas, finish, { signal });
    const source = new mb.CanvasSource(finisher?.canvas ?? canvas, { codec: video, bitrate: bitrate ?? defaultBitrate(canvas.width, canvas.height, fps), keyFrameInterval: keyFrameSeconds });
    output.addVideoTrack(source, { frameRate: fps });
    const track = sound ? new mb.AudioBufferSource({ codec: sound, bitrate: audioBitrate }) : null;
    if (track) output.addAudioTrack(track);
    await output.start();
    if (track) await track.add(audio);
    for (let frame = 0; frame < frames; frame++) {
      if (signal?.aborted) throw aborted();
      await render(frame, frame / fps);
      await finisher?.apply(frame, frame / fps);
      if (signal?.aborted) throw aborted();
      await source.add(frame / fps, 1 / fps);
      progress({ stage: 'frame', frame: frame + 1, frames });
    }
    progress({ stage: 'export' });
    await output.finalize();
    const buffer = output.target?.buffer, bytes = buffer?.byteLength ?? 0;
    if (!bytes) throw fail('encoder-failed', 'The encoder finished without a file.');
    if (bytes > maxBytes) throw fail('output-too-large', 'This export is larger than the device memory limit.');
    const blob = new Blob([buffer], { type: spec.mime });
    progress({ stage: 'ready' });
    return Object.freeze({ engine: 'webcodecs', blob, mime: spec.mime, container: spec.container, extension: spec.extension, videoCodec: video, audioCodec: sound, frames, fps, duration: frames / fps, bytes });
  } catch (cause) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await Promise.resolve().then(() => output.cancel()).catch(() => {});
    if (cause instanceof VideoExportError || cause?.name === 'AbortError') throw cause;
    const wrapped = fail('encoder-failed', cause?.message ? `The encoder stopped: ${cause.message}` : 'The encoder stopped.'); wrapped.cause = cause; throw wrapped;
  } finally { finisher?.close(); }
}

const FINISH_FIELDS = Object.freeze(['grade', 'lut', 'amount', 'print', 'seed', 'pixels', 'overlay']);
/** A checked finish, or null when there is nothing to apply (so the export runs exactly as it does without one). */
function finishSettings(finish) {
  if (finish === undefined || finish === null) return null;
  if (typeof finish !== 'object' || Array.isArray(finish)) throw new TypeError('finish must be an object such as { grade, lut, print }.');
  const unknown = Object.keys(finish).find(key => !FINISH_FIELDS.includes(key));
  if (unknown) throw new TypeError(`finish has no "${unknown}" setting. Use ${FINISH_FIELDS.join(', ')}.`);
  if (finish.pixels !== undefined && finish.pixels !== null && !fn(finish.pixels.frame)) throw new TypeError('finish.pixels must be a createGpuPixelProcessor result.');
  if (finish.overlay !== undefined && finish.overlay !== null && !fn(finish.overlay)) throw new TypeError('finish.overlay must be a function (ctx, frame, seconds).');
  const { grade = null, lut = null, amount = 1, print = null, seed = 0, pixels = null, overlay = null } = finish;
  const plain = grade === null && lut === null && print === null;
  return plain && !overlay ? null : { pixels, overlay, look: plain ? null : { grade, lut, amount, print, seed } };
}
const makeCanvas = (width, height) => {
  const canvas = globalThis.document?.createElement ? globalThis.document.createElement('canvas') : new OffscreenCanvas(width, height);
  canvas.width = width; canvas.height = height; return canvas;
};
/**
 * Finishes the frames of an export: draw on `canvas`, call `apply(frame, seconds)`, and `finisher.canvas` holds the frame after grade, then LUT,
 * then print. That canvas is always 2D, so an export carries on when the graphics card is lost and the CPU takes over halfway.
 * `finish.pixels` shares a `createGpuPixelProcessor` result; without one, a processor is made here and freed by `close()`.
 * `finish.overlay(ctx, frame, seconds)` draws on that canvas after the finish, so words stay sharp over a print look; it may run
 * more than once for a frame. An overlay alone copies the frame as it is and loads no processor.
 * Resolves to null when the finish changes nothing. Failures have the code `finish-failed`.
 */
export async function createVideoFinisher(canvas, finish, { signal, createCanvas = makeCanvas } = {}) {
  const settings = finishSettings(finish);
  if (!settings) return null;
  const stopped = cause => {
    if (signal?.aborted || cause?.name === 'AbortError') return aborted();
    const error = fail('finish-failed', cause?.message ? `The finish stopped: ${cause.message}` : 'The finish stopped.'); error.cause = cause; return error;
  };
  if (signal?.aborted) throw aborted();
  const { look, overlay } = settings;
  let pixels = settings.pixels, output, context;
  try {
    if (look) pixels ??= await (await import('./gpu-pixels.mjs')).createGpuPixelProcessor();
    output = createCanvas(canvas.width, canvas.height);
    context = output.getContext('2d');
    if (!context) throw new Error('This browser could not prepare the finish canvas.');
  } catch (cause) { if (!settings.pixels) pixels?.destroy(); throw stopped(cause); }
  return Object.freeze({
    canvas: output,
    get backend() { return look ? pixels.backend : 'cpu'; },
    async apply(frame = 0, seconds = 0) {
      const { width, height } = output;
      try {
        if (look) await pixels.frame(canvas, { ...look, target: output, width, height, signal });
        else { context.clearRect(0, 0, width, height); context.drawImage(canvas, 0, 0, width, height); }
        if (!overlay) return;
        if (signal?.aborted) throw aborted();
        context.save();
        try { await overlay(context, frame, seconds); } finally { context.restore(); }
      } catch (cause) { throw stopped(cause); }
    },
    close() { if (!settings.pixels) pixels?.destroy(); output.width = 0; output.height = 0; },
  });
}

const clockNow = timers => timers?.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
// Push each frame by hand where the track allows it, so a half-drawn canvas is never filmed; else capture at a fixed rate.
function captureFrames(canvas, fps) {
  const stream = canvas.captureStream(0), track = stream.getVideoTracks?.()[0];
  if (fn(track?.requestFrame)) return { stream, push: () => track.requestFrame() };
  stream.getTracks?.().forEach(item => item.stop());
  return { stream: canvas.captureStream(fps), push() {} };
}
// A recording runs in real time: a finish that takes longer than a frame would drift from the sound, so refuse it up front.
async function checkFinishSpeed(finisher, fps, now) {
  let best = Infinity;
  for (let attempt = 0; attempt < 3 && best > 1000 / fps; attempt++) { const before = now(); await finisher.apply(0, 0); best = Math.min(best, now() - before); }
  if (best > 1000 / fps) throw fail('finish-too-slow', 'This browser records in real time and cannot keep up with this finish. Export without it, or use another browser.');
}

/**
 * A finish for a live drawing loop that MediaRecorder films while something plays, such as a song through an `<audio>`
 * element. `render(ctx, frame, seconds)` draws the picture; `draw(seconds)` renders, finishes and pushes one frame to
 * `captureStream()`, and resolves to true once `canvas` holds it. A call made while the last frame is still being
 * finished is skipped (`dropped` counts them), so the video loses a frame instead of drifting from its sound.
 * Setup finishes frame 0 to time it: a finish slower than one frame rejects with `finish-too-slow` before anything is
 * recorded. `close()`, or aborting `signal`, releases both canvases. Resolves to null when the finish changes nothing.
 */
export async function createLiveFinisher({ width, height, fps, render, finish, signal, timers, createCanvas = makeCanvas } = {}) {
  ({ width, height, fps } = size({ width, height, fps }));
  if (!fn(render)) throw new TypeError('createLiveFinisher needs a render(ctx, frame, seconds) function.');
  if (!finishSettings(finish)) return null;
  if (signal?.aborted) throw aborted();
  const source = createCanvas(width, height);
  let finisher = null, busy = true, closed = false, frames = 0, dropped = 0, push = null;
  // A frame in progress still reads both canvases, so they are released when it ends.
  const release = () => { finisher?.close(); source.width = 0; source.height = 0; };
  const close = () => { if (closed) return; closed = true; signal?.removeEventListener('abort', close); if (!busy) release(); };
  signal?.addEventListener('abort', close, { once: true });
  let context;
  try {
    context = source.getContext('2d');
    if (!context) throw fail('finish-failed', 'This browser could not prepare the finish canvas.');
    finisher = await createVideoFinisher(source, finish, { signal, createCanvas });
    await render(context, 0, 0);
    await checkFinishSpeed(finisher, fps, clockNow(timers));
    if (signal?.aborted) throw aborted();
  } catch (cause) { busy = false; if (closed) release(); else close(); throw cause; }
  busy = false;
  return Object.freeze({
    canvas: finisher.canvas,
    get backend() { return finisher.backend; },
    get frames() { return frames; },
    get dropped() { return dropped; },
    captureStream() {
      if (closed || !fn(finisher.canvas.captureStream)) throw fail('recorder-missing', 'This browser cannot record a canvas.');
      const capture = captureFrames(finisher.canvas, fps); push = capture.push; return capture.stream;
    },
    async draw(seconds = 0) {
      if (closed) return false;
      if (busy) { dropped++; return false; }
      busy = true;
      try {
        await render(context, frames, seconds); await finisher.apply(frames, seconds);
        if (closed) return false;
        frames++; push?.(); return true;
      } catch (cause) { if (closed) return false; throw cause; }
      finally { busy = false; if (closed) release(); }
    },
    close,
  });
}

// Wait `ms` on the host clock; cancelling rejects at once.
function pause(ms, signal, { set, clear }) {
  if (signal?.aborted) return Promise.reject(aborted());
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const canceled = () => { clear(timer); reject(aborted()); };
    const timer = set(() => { signal?.removeEventListener('abort', canceled); resolve(); }, ms);
    signal?.addEventListener('abort', canceled, { once: true });
  });
}

/**
 * The real-time fallback with the same `render(frame, seconds)` contract as `encodeCanvasVideo`, for browsers or
 * hosts without the muxer. Each frame is drawn, pushed with `requestFrame()` when the track has it, and held for
 * 1/fps of wall-clock time while MediaRecorder writes it. `audio` (an `AudioBuffer`) plays into the recording from
 * frame 0 through a muted Web Audio graph; `audioTracks` adds live tracks instead. Cancelling or any failure stops
 * the recorder and returns no file. The tab must stay visible: hidden tabs slow timers and the clip drifts.
 * A `finish` slower than one frame is refused before recording starts (`finish-too-slow`).
 */
export async function recordCanvasVideo({ canvas, render, frames, fps = 30, mimeType, audio, audioTracks = [], bitrate, signal, onProgress, maxBytes = VIDEO_EXPORT_LIMITS.maximumOutputBytes, env = globalThis, timers, finish } = {}) {
  if (!canvas || !fn(render)) throw new TypeError('recordCanvasVideo needs a canvas and a render(frame, seconds) function.');
  if (!fn(canvas.captureStream) || !fn(env.MediaRecorder)) throw fail('recorder-missing', 'This browser cannot record a canvas.');
  ({ fps } = size({ width: canvas.width, height: canvas.height, fps }));
  if (!Number.isInteger(frames) || frames < 1 || frames / fps > VIDEO_EXPORT_LIMITS.maximumSeconds) throw new RangeError(`frames must be a positive integer covering at most ${VIDEO_EXPORT_LIMITS.maximumSeconds} seconds.`);
  if (!Array.isArray(audioTracks)) throw new TypeError('audioTracks must be an array of MediaStreamTrack.');
  finishSettings(finish);
  const sound = !!audio || audioTracks.length > 0;
  const type = mimeType ?? (fn(env.MediaRecorder.isTypeSupported) ? chooseRecorderType(value => env.MediaRecorder.isTypeSupported(value), { audio: sound }) : null);
  if (!type) throw fail('recorder-missing', 'This browser has no supported recording format.');
  if (audio && !fn(env.AudioContext)) throw fail('audio-missing', 'This browser cannot play the soundtrack into a recording.');
  const progress = event => { try { onProgress?.(normalizeProgress(event)); } catch { /* A host callback never breaks an export. */ } };
  const timing = clock(timers), now = clockNow(timers);
  if (signal?.aborted) throw aborted();
  progress({ stage: 'prepare' });
  const finisher = await createVideoFinisher(canvas, finish, { signal }), shown = finisher?.canvas ?? canvas;
  const { stream, push } = captureFrames(shown, fps);
  let context, player, recorder;
  try {
    if (audio) {
      context = new env.AudioContext({ sampleRate: audio.sampleRate });
      await waitForExportSetup(() => context.resume(), { signal, timers, message: 'The soundtrack could not start.' });
      player = context.createBufferSource(); player.buffer = audio;
      const destination = context.createMediaStreamDestination(); player.connect(destination);
      destination.stream.getAudioTracks().forEach(item => stream.addTrack(item));
    }
    audioTracks.forEach(item => stream.addTrack(item));
    recorder = new env.MediaRecorder(stream, { mimeType: type, ...(bitrate ? { videoBitsPerSecond: bitrate } : {}) });
    const chunks = []; let bytes = 0, failure = null;
    const stopped = new Promise(resolve => recorder.addEventListener('stop', resolve, { once: true }));
    recorder.addEventListener('dataavailable', event => {
      if (!event.data?.size || failure) return;
      bytes += event.data.size;
      if (bytes > maxBytes) failure = fail('output-too-large', 'This export is larger than the device memory limit.'); else chunks.push(event.data);
    });
    recorder.addEventListener('error', event => { failure ??= fail('recorder-failed', event?.error?.message ? `The recorder stopped: ${event.error.message}` : 'The recorder stopped.'); });
    await render(0, 0);
    if (signal?.aborted) throw aborted();
    if (finisher) await checkFinishSpeed(finisher, fps, now);
    recorder.start(1000); player?.start();
    const started = now();
    for (let frame = 0; frame < frames; frame++) {
      if (frame) { await render(frame, frame / fps); await finisher?.apply(frame, frame / fps); }
      if (signal?.aborted) throw aborted();
      if (failure) throw failure;
      push();
      progress({ stage: 'frame', frame: frame + 1, frames });
      await pause(started + (frame + 1) * 1000 / fps - now(), signal, timing);
    }
    progress({ stage: 'export' });
    recorder.stop(); await stopped;
    if (failure) throw failure;
    const blob = new Blob(chunks, { type: recorder.mimeType || type });
    if (!blob.size) throw fail('encoder-failed', 'The recorder finished without a file.');
    progress({ stage: 'ready' });
    const mime = blob.type || type;
    return Object.freeze({ engine: 'recorder', blob, mime, container: videoExtension(mime), extension: videoExtension(mime), videoCodec: null, audioCodec: null, frames, fps, duration: frames / fps, bytes: blob.size });
  } catch (cause) {
    try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* Already stopped. */ }
    if (cause instanceof VideoExportError || cause?.name === 'AbortError') throw cause;
    const wrapped = fail('recorder-failed', cause?.message ? `The recorder stopped: ${cause.message}` : 'The recorder stopped.'); wrapped.cause = cause; throw wrapped;
  } finally {
    try { player?.stop(); } catch { /* Never started. */ }
    stream.getTracks?.().forEach(item => item.stop());
    await Promise.resolve(context?.close?.()).catch(() => {});
    finisher?.close();
  }
}

/**
 * Export with whatever `probeVideoExport` chose: WebCodecs through `mediabunny`, or the real-time recorder.
 * `audio` is an `AudioBuffer` for either path. When WebCodecs fails mid-way (`encoder-failed`) and the probe named a
 * recorder type, the export restarts once on the recorder unless `fallback` is false. Result has `engine`.
 */
export async function exportCanvasVideo({ probe, mediabunny, fallback = true, ...options } = {}) {
  const record = () => recordCanvasVideo({ ...options, audio: options.audio, mimeType: probe.recorderType });
  if (probe?.engine === 'webcodecs') {
    try { return await encodeCanvasVideo({ ...options, mediabunny, format: probe.container, videoCodec: probe.videoCodec, audioCodec: probe.audioCodec ?? undefined, audio: probe.audioCodec ? options.audio : undefined }); }
    catch (cause) { if (!fallback || !probe.recorderType || cause?.code !== 'encoder-failed' || options.signal?.aborted) throw cause; return record(); }
  }
  if (probe?.engine === 'recorder' && probe.recorderType) return record();
  throw fail('unsupported', 'This browser cannot export video.');
}
