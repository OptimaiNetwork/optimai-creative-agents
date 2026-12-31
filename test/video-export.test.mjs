import test from 'node:test';
import assert from 'node:assert/strict';
import { VIDEO_EXPORT_LIMITS, VIDEO_EXPORT_FORMATS, RECORDER_VIDEO_TYPES, VideoExportError, chooseRecorderType, checkExportDuration, exportFrameCount, videoExtension, videoExportFilename, waitForExportSetup, readMediaForExport, waitMediaReady, rewindMedia, saveBlob, probeVideoExport, encodeCanvasVideo, recordCanvasVideo, exportCanvasVideo, createVideoFinisher, createLiveFinisher } from '../src/video-export.mjs';
import { gradePixels } from '../src/color-grade.mjs';
import { applyLut, filmLut } from '../src/lut.mjs';
import { printPixels } from '../src/print.mjs';

// A fake mediabunny with the same surface as 1.62.1: it records every call and builds a byte "file" from frames.
function fakeMediabunny({ encodable = () => true, failAt, noAudio } = {}) {
  const log = [];
  class Output {
    constructor({ format, target }) { this.format = format; this.target = target; this.state = 'pending'; this.tracks = []; log.push(['output', format.kind]); }
    addVideoTrack(source, meta) { this.tracks.push(source); source.output = this; log.push(['video-track', source.config.codec, meta.frameRate]); }
    addAudioTrack(source) { this.tracks.push(source); log.push(['audio-track', source.config.codec]); }
    async start() { this.state = 'started'; log.push(['start']); }
    async finalize() { this.state = 'finalized'; this.target.buffer = new Uint8Array(this.tracks[0].frames.length * 10 + 8).buffer; log.push(['finalize']); }
    async cancel() { this.state = 'canceled'; log.push(['cancel']); }
  }
  class CanvasSource {
    constructor(canvas, config) { this.canvas = canvas; this.config = config; this.frames = []; }
    async add(timestamp, duration) { if (failAt === this.frames.length) throw new Error('GPU lost'); this.frames.push([timestamp, duration, this.canvas.drawn]); }
  }
  const mb = { log, Output, CanvasSource, BufferTarget: class { buffer = null; }, Mp4OutputFormat: class { kind = 'mp4'; }, WebMOutputFormat: class { kind = 'webm'; },
    canEncodeVideo: async (codec, options) => { log.push(['can-video', codec, options.width]); return encodable(codec); },
    canEncodeAudio: async codec => { log.push(['can-audio', codec]); return encodable(codec); } };
  if (!noAudio) mb.AudioBufferSource = class { constructor(config) { this.config = config; } async add(buffer) { log.push(['audio', buffer.duration]); } };
  return mb;
}
const webCodecs = (extra = {}) => ({ VideoEncoder: function () {}, VideoFrame: function () {}, AudioEncoder: function () {}, ...extra });
const recorder = supported => ({ MediaRecorder: { isTypeSupported: type => supported.includes(type) } });
const fakeTimers = () => { const timers = new Map(); let id = 0; return { timers, setTimeout: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clearTimeout: key => timers.delete(key), fire(ms) { for (const [key, timer] of timers) if (timer.ms === ms) { timers.delete(key); timer.fn(); } } }; };

test('recorder types keep the old order, skip throwing encoders and respect silence and container', () => {
  assert.equal(RECORDER_VIDEO_TYPES[0], 'video/webm;codecs=vp9,opus');
  assert.equal(chooseRecorderType(mime => mime === 'video/mp4'), 'video/mp4');
  assert.equal(chooseRecorderType(mime => mime === 'video/webm;codecs=vp8,opus'), 'video/webm;codecs=vp8,opus');
  assert.equal(chooseRecorderType(() => false), null);
  assert.equal(chooseRecorderType(() => { throw new Error('nope'); }), null);
  assert.equal(chooseRecorderType(() => true, { audio: false }), 'video/webm;codecs=vp9');
  assert.equal(chooseRecorderType(() => true, { container: 'mp4' }), 'video/mp4');
});

test('durations, frame counts and file names are bounded and safe', () => {
  for (const seconds of [NaN, Infinity, -1, 0]) assert.equal(checkExportDuration(seconds), 'unreadable');
  assert.equal(checkExportDuration(300.1), 'too-long');
  for (const seconds of [0.1, 120, 300]) assert.equal(checkExportDuration(seconds), null);
  assert.equal(checkExportDuration(61, { maximumSeconds: 60 }), 'too-long');
  assert.equal(exportFrameCount(2, 30), 60); assert.equal(exportFrameCount(2.01, 30), 61); assert.equal(exportFrameCount(0.001, 30), 1);
  assert.throws(() => exportFrameCount(0, 30), RangeError);
  assert.equal(videoExtension('video/mp4;codecs=avc1'), 'mp4'); assert.equal(videoExtension('video/webm;codecs=vp9'), 'webm');
  assert.equal(videoExportFilename('After the rain', 'video/mp4', { suffix: '· visualizer' }), 'After the rain · visualizer.mp4');
  assert.equal(videoExportFilename('test/../../a <b>', 'video/webm'), 'test....a b.webm');
  assert.equal(videoExportFilename('  \u0000 ', 'video/webm', { fallback: 'Sound Canvas' }), 'Sound Canvas.webm');
  assert.equal(videoExportFilename('x'.repeat(300), 'video/mp4').length, 104);
  assert.ok(videoExportFilename('우리 노래', 'video/mp4').startsWith('우리 노래'));
});

test('setup waits resolve, time out with a code, cancel, and ignore late results', async () => {
  const clock = fakeTimers();
  assert.equal(await waitForExportSetup(() => 'ok', { timers: clock }), 'ok');
  assert.equal(clock.timers.size, 0, 'the deadline is cleared once setup settles');
  let pending = waitForExportSetup(() => new Promise(() => {}), { timers: clock, message: 'Playback could not start in time.' });
  assert.equal([...clock.timers.values()][0].ms, VIDEO_EXPORT_LIMITS.setupTimeoutMs);
  clock.fire(15_000);
  await assert.rejects(pending, error => error instanceof VideoExportError && error.code === 'setup-timeout' && /in time/.test(error.message));
  const controller = new AbortController();
  pending = waitForExportSetup(() => new Promise(() => {}), { signal: controller.signal, timers: clock });
  controller.abort(); await assert.rejects(pending, { name: 'AbortError' }); assert.equal(clock.timers.size, 0);
  await assert.rejects(waitForExportSetup(() => 1, { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(waitForExportSetup(() => { throw new Error('sync'); }, { timers: clock }), /sync/);
});

test('media reads are whole, capped and never partial', async () => {
  const body = (...parts) => new Response(new ReadableStream({ start(c) { for (const part of parts) c.enqueue(new TextEncoder().encode(part)); c.close(); } }), { headers: { 'content-type': 'audio/mpeg' } });
  const blob = await readMediaForExport('https://example.invalid/song.mp3', { fetch: async () => body('complete ', 'song') });
  assert.equal(await blob.text(), 'complete song'); assert.equal(blob.type, 'audio/mpeg');
  await assert.rejects(readMediaForExport(body('0123456789', 'abc'), { maxBytes: 12 }), { code: 'source-too-large' });
  await assert.rejects(readMediaForExport(new Response('x', { headers: { 'content-length': '100' } }), { maxBytes: 10 }), { code: 'source-too-large' });
  await assert.rejects(readMediaForExport(new Response(null, { status: 404 })), { code: 'source-unavailable' });
  await assert.rejects(readMediaForExport(body()), { code: 'source-empty' });
  const controller = new AbortController(); controller.abort();
  await assert.rejects(readMediaForExport(body('x'), { signal: controller.signal }), { name: 'AbortError' });
});

test('ready and rewind wait for real media events and map failures to codes', async () => {
  const clock = fakeTimers();
  const media = new EventTarget(); let time = 30, loads = 0;
  Object.defineProperty(media, 'currentTime', { get: () => time, set: value => { time = value; queueMicrotask(() => media.dispatchEvent(new Event('seeked'))); } });
  media.readyState = 1; media.load = () => { loads++; queueMicrotask(() => media.dispatchEvent(new Event('canplay'))); };
  await waitMediaReady(media, { timers: clock }); assert.equal(loads, 1); assert.equal(media.preload, 'auto');
  media.readyState = 4; await waitMediaReady(media, { timers: clock }); assert.equal(loads, 1, 'a ready element is not reloaded');
  await rewindMedia(media, { timers: clock }); assert.equal(time, 0);
  await rewindMedia(media, { timers: clock });
  assert.equal(clock.timers.size, 0);
  const bad = new EventTarget(); Object.defineProperty(bad, 'currentTime', { get: () => 10, set: () => queueMicrotask(() => bad.dispatchEvent(new Event('error'))) });
  await assert.rejects(rewindMedia(bad, { timers: clock }), { code: 'seek-error' });
  const stuck = new EventTarget(); stuck.currentTime = 10;
  const pending = rewindMedia(stuck, { timers: clock }); clock.fire(VIDEO_EXPORT_LIMITS.seekTimeoutMs);
  await assert.rejects(pending, { code: 'seek-timeout' });
  const slow = new EventTarget(); slow.readyState = 0; slow.load = () => {};
  const loading = waitMediaReady(slow, { timers: clock }); clock.fire(VIDEO_EXPORT_LIMITS.setupTimeoutMs);
  await assert.rejects(loading, { code: 'media-timeout' });
});

test('saveBlob clicks a download link and revokes its URL later', () => {
  const clock = fakeTimers(), revoked = [], link = { clicked: 0, click() { this.clicked++; } };
  saveBlob(new Blob(['v']), 'Song.webm', { document: { createElement: () => link }, URL: { createObjectURL: () => 'blob:1', revokeObjectURL: url => revoked.push(url) }, timers: clock });
  assert.deepEqual([link.href, link.download, link.clicked], ['blob:1', 'Song.webm', 1]);
  assert.deepEqual(revoked, []); clock.fire(30_000); assert.deepEqual(revoked, ['blob:1']);
});

test('saveBlob calls the browser timer unbound, as browsers require', () => {
  // Browsers throw "Illegal invocation" when setTimeout runs with any `this` but the global object or undefined.
  const real = globalThis.setTimeout, calls = [];
  globalThis.setTimeout = function (fn, ms) { if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation'); calls.push(ms); return 0; };
  try {
    const link = { click() {} };
    saveBlob(new Blob(['v']), 'Clip.mp4', { document: { createElement: () => link }, URL: { createObjectURL: () => 'blob:2', revokeObjectURL() {} } });
    assert.deepEqual(calls, [30_000]);
  } finally { globalThis.setTimeout = real; }
});

test('the probe prefers WebCodecs MP4, falls back by codec, container and peer, and always names the recorder fallback', async () => {
  const supported = ['video/webm;codecs=vp9,opus', 'video/mp4'];
  let plan = await probeVideoExport({ width: 1280, height: 720, mediabunny: fakeMediabunny(), env: { ...webCodecs(), ...recorder(supported) } });
  assert.deepEqual({ ...plan }, { engine: 'webcodecs', container: 'mp4', mime: 'video/mp4', extension: 'mp4', videoCodec: 'avc', audioCodec: 'aac', recorderType: 'video/webm;codecs=vp9,opus', reason: null });
  assert.ok(Object.isFrozen(plan));
  // No AAC encoder (common on Linux Chromium): MP4 can still carry Opus.
  plan = await probeVideoExport({ mediabunny: fakeMediabunny({ encodable: codec => codec !== 'aac' }), env: webCodecs() });
  assert.deepEqual([plan.container, plan.videoCodec, plan.audioCodec], ['mp4', 'avc', 'opus']);
  // No H.264 or AAC at all, WebM only.
  plan = await probeVideoExport({ format: 'webm', mediabunny: fakeMediabunny({ encodable: codec => ['vp8', 'opus'].includes(codec) }), env: webCodecs() });
  assert.deepEqual([plan.container, plan.videoCodec, plan.audioCodec], ['webm', 'vp8', 'opus']);
  // A silent export needs no audio encoder.
  plan = await probeVideoExport({ audio: false, mediabunny: fakeMediabunny({ noAudio: true }), env: webCodecs({ AudioEncoder: undefined }) });
  assert.deepEqual([plan.engine, plan.audioCodec], ['webcodecs', null]);
  plan = await probeVideoExport({ env: { ...webCodecs(), ...recorder(supported) } });
  assert.deepEqual([plan.engine, plan.mime, plan.reason], ['recorder', 'video/webm;codecs=vp9,opus', 'muxer-missing']);
  plan = await probeVideoExport({ mediabunny: fakeMediabunny(), env: recorder(['video/mp4']) });
  assert.deepEqual([plan.engine, plan.extension, plan.reason], ['recorder', 'mp4', 'webcodecs-missing']);
  plan = await probeVideoExport({ mediabunny: fakeMediabunny({ encodable: () => false }), env: webCodecs() });
  assert.deepEqual([plan.engine, plan.reason, plan.recorderType], ['none', 'codec-missing', null]);
  plan = await probeVideoExport({ format: 'mp4', env: recorder(['video/webm;codecs=vp9,opus']) });
  assert.equal(plan.engine, 'none', 'an MP4-only request never returns a WebM recorder');
  await assert.rejects(probeVideoExport({ width: 1281 }), RangeError);
  await assert.rejects(probeVideoExport({ width: 8192 }), RangeError);
  await assert.rejects(probeVideoExport({ fps: 0 }), RangeError);
  await assert.rejects(probeVideoExport({ format: 'gif' }), RangeError);
});

test('without the peer probe the browser encoder config check decides', async () => {
  const asked = [], mb = fakeMediabunny(); delete mb.canEncodeVideo; delete mb.canEncodeAudio;
  const env = webCodecs({ VideoEncoder: class { static async isConfigSupported(config) { asked.push(config.codec); return { supported: config.codec.startsWith('vp09') }; } }, AudioEncoder: class { static async isConfigSupported(config) { return { supported: config.codec === 'opus' }; } } });
  const plan = await probeVideoExport({ width: 640, height: 360, mediabunny: mb, env });
  assert.deepEqual([plan.container, plan.videoCodec, plan.audioCodec], ['mp4', 'vp9', 'opus']);
  assert.deepEqual(asked, ['avc1.640028', 'vp09.00.40.08']);
});

test('frame-by-frame encoding is exact, ordered and reports shared progress', async () => {
  const mb = fakeMediabunny(), canvas = { width: 320, height: 180, drawn: -1 }, events = [];
  const result = await encodeCanvasVideo({ mediabunny: mb, canvas, frames: 6, fps: 3, audio: { duration: 2 }, render: async (frame, seconds) => { canvas.drawn = frame; assert.equal(seconds, frame / 3); }, onProgress: event => events.push(event.stage === 'frame' ? `frame ${event.frame}/${event.frames}` : event.stage) });
  assert.deepEqual([result.mime, result.container, result.videoCodec, result.audioCodec, result.frames, result.duration, result.bytes], ['video/mp4', 'mp4', 'avc', 'aac', 6, 2, 68]);
  assert.equal(result.blob.type, 'video/mp4'); assert.equal(result.blob.size, 68);
  const source = mb.log.find(([kind]) => kind === 'video-track');
  assert.deepEqual(source, ['video-track', 'avc', 3]);
  assert.deepEqual(mb.log.map(([kind]) => kind), ['output', 'video-track', 'audio-track', 'start', 'audio', 'finalize']);
  assert.deepEqual(events, ['prepare', 'frame 1/6', 'frame 2/6', 'frame 3/6', 'frame 4/6', 'frame 5/6', 'frame 6/6', 'export', 'ready']);
  const webm = await encodeCanvasVideo({ mediabunny: mb, canvas, frames: 2, format: 'webm', videoCodec: 'vp8', render() {} });
  assert.deepEqual([webm.mime, webm.videoCodec, webm.audioCodec], ['video/webm', 'vp8', null]);
});

test('every encode failure cancels the output and never returns a partial file', async () => {
  const canvas = { width: 64, height: 64 };
  let mb = fakeMediabunny({ failAt: 2 });
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 5, render() {} }), error => error.code === 'encoder-failed' && /GPU lost/.test(error.message) && error.cause instanceof Error);
  assert.equal(mb.log.at(-1)[0], 'cancel');
  mb = fakeMediabunny(); const controller = new AbortController();
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 5, signal: controller.signal, render(frame) { if (frame === 1) controller.abort(); } }), { name: 'AbortError' });
  assert.equal(mb.log.at(-1)[0], 'cancel'); assert.ok(!mb.log.some(([kind]) => kind === 'finalize'));
  mb = fakeMediabunny();
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 4, maxBytes: 10, render() {} }), { code: 'output-too-large' });
  await assert.rejects(encodeCanvasVideo({ mediabunny: null, canvas, frames: 1, render() {} }), { code: 'muxer-missing' });
  await assert.rejects(encodeCanvasVideo({ mediabunny: fakeMediabunny({ noAudio: true }), canvas, frames: 1, audio: {}, render() {} }), { code: 'muxer-missing' });
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 1, format: 'webm', videoCodec: 'avc', render() {} }), RangeError);
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 1, format: 'webm', audio: {}, audioCodec: 'aac', render() {} }), /cannot carry aac/);
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 30 * 301, render() {} }), RangeError);
  await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas: { width: 63, height: 64 }, frames: 1, render() {} }), RangeError);
  const progressThrows = await encodeCanvasVideo({ mediabunny: fakeMediabunny(), canvas, frames: 1, render() {}, onProgress() { throw new Error('host bug'); } });
  assert.equal(progressThrows.frames, 1, 'a throwing progress callback never breaks an export');
});

test('formats describe what each container can carry', () => {
  assert.deepEqual([...VIDEO_EXPORT_FORMATS.mp4.video], ['avc', 'vp9', 'av1', 'hevc']);
  assert.deepEqual([...VIDEO_EXPORT_FORMATS.webm.audio], ['opus']);
  assert.ok(Object.isFrozen(VIDEO_EXPORT_FORMATS.webm.video));
});

// A fake recording stack: a canvas whose captured track can push frames, a MediaRecorder that writes one chunk per
// pushed frame, a Web Audio graph and a virtual clock that advances by each wait.
function recordingStack({ requestFrame = true, chunkBytes = 10, failOnFrame, audioContext = true } = {}) {
  const log = [], clock = { now: 0, waits: [] };
  const track = kind => ({ kind, stopped: false, stop() { this.stopped = true; log.push(['stop-track', kind]); } });
  const canvas = { width: 320, height: 180, drawn: -1, captureStream(rate) {
    const video = track('video'), tracks = [video];
    if (requestFrame) video.requestFrame = () => { log.push(['push', canvas.drawn]); stack.recorder?.frame(); };
    log.push(['capture', rate]);
    return { getVideoTracks: () => [video], getTracks: () => tracks, addTrack: item => { tracks.push(item); log.push(['add-track', item.kind]); } };
  } };
  class MediaRecorder extends EventTarget {
    static isTypeSupported = type => type.startsWith('video/webm');
    constructor(stream, options) { super(); this.stream = stream; this.mimeType = options.mimeType; this.options = options; this.state = 'inactive'; this.pushed = 0; stack.recorder = this; log.push(['recorder', options.mimeType, stream.getTracks().length]); }
    start(slice) { this.state = 'recording'; log.push(['start', slice]); }
    frame() { this.pushed++; if (failOnFrame === this.pushed) this.dispatchEvent(Object.assign(new Event('error'), { error: new Error('disk full') })); const event = new Event('dataavailable'); event.data = new Blob([new Uint8Array(chunkBytes)]); this.dispatchEvent(event); }
    stop() { if (this.state === 'inactive') return; this.state = 'inactive'; log.push(['recorder-stop']); queueMicrotask(() => this.dispatchEvent(new Event('stop'))); }
  }
  class AudioContext {
    constructor(options) { log.push(['audio-context', options.sampleRate]); }
    async resume() { log.push(['resume']); }
    createBufferSource() { return { connect() {}, start() { log.push(['play']); }, stop() { log.push(['stop-audio']); } }; }
    createMediaStreamDestination() { return { stream: { getAudioTracks: () => [track('audio')] } }; }
    async close() { log.push(['audio-close']); }
  }
  const env = { MediaRecorder, ...(audioContext ? { AudioContext } : {}) };
  const timers = { now: () => clock.now, setTimeout: (callback, ms) => setImmediate(() => { clock.now += ms; clock.waits.push(ms); callback(); }), clearTimeout: id => clearImmediate(id) };
  const stack = { log, clock, canvas, env, timers, render: frame => { canvas.drawn = frame; log.push(['draw', frame]); } };
  return stack;
}

test('the recorder fallback draws, pushes and holds every frame in real time, then returns the file', async () => {
  const stack = recordingStack(), events = [];
  const result = await recordCanvasVideo({ canvas: stack.canvas, render: stack.render, frames: 6, fps: 30, env: stack.env, timers: stack.timers, onProgress: event => events.push(event.stage) });
  assert.deepEqual([result.engine, result.mime, result.extension, result.frames, result.duration, result.bytes], ['recorder', 'video/webm;codecs=vp9', 'webm', 6, 0.2, 60]);
  assert.deepEqual(stack.log.filter(([kind]) => kind === 'push').map(([, frame]) => frame), [0, 1, 2, 3, 4, 5], 'each frame is pushed once, in order, after it is drawn');
  assert.deepEqual(stack.log.slice(0, 4), [['capture', 0], ['recorder', 'video/webm;codecs=vp9', 1], ['draw', 0], ['start', 1000]], 'frame 0 is drawn before recording starts');
  assert.ok(Math.abs(stack.clock.now - 200) < 1e-9, 'six frames at 30 fps hold for 200 ms of wall clock');
  assert.ok(stack.log.filter(([kind]) => kind === 'stop-track').length >= 1);
  assert.deepEqual([events[0], events.at(-2), events.at(-1), events.filter(stage => stage === 'frame').length], ['prepare', 'export', 'ready', 6]);
});

test('without requestFrame the canvas is captured at the frame rate; an AudioBuffer plays into the recording', async () => {
  const stack = recordingStack({ requestFrame: false });
  const recorder = recordCanvasVideo({ canvas: stack.canvas, render: stack.render, frames: 3, fps: 24, audio: { sampleRate: 44100, duration: 1 }, env: stack.env, timers: stack.timers });
  // Nothing pushes frames here, so the fake recorder writes one chunk when stopped.
  const realStop = stack.env.MediaRecorder.prototype.stop;
  stack.env.MediaRecorder.prototype.stop = function () { this.frame(); realStop.call(this); };
  const result = await recorder;
  stack.env.MediaRecorder.prototype.stop = realStop;
  assert.equal(result.mime, 'video/webm;codecs=vp9,opus', 'a soundtrack picks a recorder type with audio');
  const kinds = stack.log.map(([kind, value]) => value === undefined ? kind : `${kind}:${value}`);
  assert.deepEqual(kinds.filter(kind => kind.startsWith('capture')), ['capture:0', 'capture:24']);
  for (const [before, after] of [['audio-context:44100', 'resume'], ['resume', 'add-track:audio'], ['start:1000', 'play'], ['recorder-stop', 'stop-audio'], ['stop-audio', 'audio-close']]) assert.ok(kinds.indexOf(before) < kinds.indexOf(after), `${before} before ${after}`);
});

test('the recorder fallback cancels, caps its size and names every failure', async () => {
  const controller = new AbortController(), stack = recordingStack();
  await assert.rejects(recordCanvasVideo({ canvas: stack.canvas, render: frame => { stack.render(frame); if (frame === 2) controller.abort(); }, frames: 10, env: stack.env, timers: stack.timers, signal: controller.signal }), { name: 'AbortError' });
  assert.ok(stack.log.some(([kind]) => kind === 'recorder-stop') && stack.log.some(([kind]) => kind === 'stop-track'), 'the recorder and tracks stop');
  const big = recordingStack({ chunkBytes: 600 });
  await assert.rejects(recordCanvasVideo({ canvas: big.canvas, render: big.render, frames: 5, maxBytes: 1000, env: big.env, timers: big.timers }), { code: 'output-too-large' });
  const broken = recordingStack({ failOnFrame: 2 });
  await assert.rejects(recordCanvasVideo({ canvas: broken.canvas, render: broken.render, frames: 5, env: broken.env, timers: broken.timers }), { code: 'recorder-failed', message: /disk full/ });
  const plain = recordingStack();
  await assert.rejects(recordCanvasVideo({ canvas: plain.canvas, render: plain.render, frames: 2, env: {}, timers: plain.timers }), { code: 'recorder-missing' });
  await assert.rejects(recordCanvasVideo({ canvas: { ...plain.canvas, captureStream: undefined }, render: plain.render, frames: 2, env: plain.env }), { code: 'recorder-missing' });
  await assert.rejects(recordCanvasVideo({ canvas: plain.canvas, render: plain.render, frames: 2, env: { MediaRecorder: class { static isTypeSupported = () => false; } } }), { code: 'recorder-missing' });
  const silent = recordingStack({ audioContext: false });
  await assert.rejects(recordCanvasVideo({ canvas: silent.canvas, render: silent.render, frames: 2, audio: { sampleRate: 48000 }, env: silent.env, timers: silent.timers }), { code: 'audio-missing' });
  await assert.rejects(recordCanvasVideo({ canvas: plain.canvas, render: plain.render, frames: 0, env: plain.env }), RangeError);
  await assert.rejects(recordCanvasVideo({ canvas: plain.canvas, frames: 2, env: plain.env }), TypeError);
});

test('exportCanvasVideo follows the probe, falls back to the recorder once, and refuses when nothing works', async () => {
  const stack = recordingStack(), mb = fakeMediabunny();
  const webcodecs = { engine: 'webcodecs', container: 'webm', mime: 'video/webm', extension: 'webm', videoCodec: 'vp8', audioCodec: null, recorderType: 'video/webm;codecs=vp8', reason: null };
  const encoded = await exportCanvasVideo({ probe: webcodecs, mediabunny: mb, canvas: stack.canvas, render: stack.render, frames: 4, audio: { duration: 1 }, env: stack.env, timers: stack.timers });
  assert.deepEqual([encoded.engine, encoded.container, encoded.videoCodec, encoded.audioCodec], ['webcodecs', 'webm', 'vp8', null], 'a silent probe drops the soundtrack');
  assert.ok(!mb.log.some(([kind]) => kind === 'audio'));
  const fallen = await exportCanvasVideo({ probe: webcodecs, mediabunny: fakeMediabunny({ failAt: 1 }), canvas: stack.canvas, render: stack.render, frames: 4, env: stack.env, timers: stack.timers });
  assert.deepEqual([fallen.engine, fallen.mime], ['recorder', 'video/webm;codecs=vp8'], 'an encoder failure restarts on the recorder');
  await assert.rejects(exportCanvasVideo({ probe: webcodecs, fallback: false, mediabunny: fakeMediabunny({ failAt: 1 }), canvas: stack.canvas, render: stack.render, frames: 4, env: stack.env, timers: stack.timers }), { code: 'encoder-failed' });
  await assert.rejects(exportCanvasVideo({ probe: { ...webcodecs, recorderType: null }, mediabunny: fakeMediabunny({ failAt: 1 }), canvas: stack.canvas, render: stack.render, frames: 4 }), { code: 'encoder-failed' });
  const recorded = await exportCanvasVideo({ probe: { engine: 'recorder', recorderType: 'video/webm;codecs=vp9', reason: 'muxer-missing' }, canvas: stack.canvas, render: stack.render, frames: 2, env: stack.env, timers: stack.timers });
  assert.equal(recorded.engine, 'recorder');
  await assert.rejects(exportCanvasVideo({ probe: { engine: 'none', recorderType: null }, canvas: stack.canvas, render: stack.render, frames: 2 }), { code: 'unsupported' });
  await assert.rejects(exportCanvasVideo({ canvas: stack.canvas, render: stack.render, frames: 2 }), { code: 'unsupported' });
});

// Real CPU pixels behind a tiny 2D canvas, so a finish is checked on bytes rather than on call logs.
function pixelCanvas(width, height, extra = {}) {
  let data = new Uint8ClampedArray(width * height * 4);
  const canvas = { width, height, ...extra, get data() { return data; }, getContext(kind) {
    return kind !== '2d' ? null : { save() {}, restore() {}, fillRect(x, y, w, h) { for (let row = y; row < y + h; row++) for (let at = x; at < x + w; at++) data.set([255, 255, 255, 255], (row * width + at) * 4); }, clearRect() { data.fill(0); }, drawImage(source) { data.set(source.data); }, getImageData: () => ({ data: data.slice(), width, height }), putImageData(image) { data.set(image.data); } };
  } };
  return canvas;
}
/** Runs `task` with a document that makes pixel canvases, and returns the canvases it made. */
async function withDocument(task, extra) {
  const before = globalThis.document, made = [];
  globalThis.document = { createElement: () => { const canvas = pixelCanvas(8, 6, extra?.()); made.push(canvas); return canvas; } };
  try { await task(made); } finally { if (before === undefined) delete globalThis.document; else globalThis.document = before; }
}
const paint = (canvas, frame) => { for (let i = 0; i < canvas.data.length; i += 4) canvas.data.set([40 + i % 90, 90 + frame * 20, 160 - i % 70, 255], i); };

test('a finish reaches every encoded frame, in grade, LUT, print order, and leaves the drawing canvas alone', async () => {
  const finish = { grade: 'warm', lut: filmLut('golden'), amount: 0.7, print: { look: 'bayer', scale: 1 } };
  await withDocument(async made => {
    const canvas = pixelCanvas(8, 6), encoded = [], mb = fakeMediabunny();
    mb.CanvasSource.prototype.add = async function () { this.frames.push(1); encoded.push(this.canvas.data.slice()); };
    const result = await encodeCanvasVideo({ mediabunny: mb, canvas, frames: 3, render: frame => paint(canvas, frame), finish });
    assert.equal(result.frames, 3); assert.equal(made.length, 1, 'one finish canvas serves the whole export');
    for (let frame = 0; frame < 3; frame++) {
      const source = pixelCanvas(8, 6); paint(source, frame);
      const expected = source.data.slice();
      gradePixels(expected, 8, 6, 'warm', { seed: 0 }); applyLut(expected, 8, 6, finish.lut, { amount: 0.7 }); printPixels(expected, 8, 6, finish.print, expected);
      assert.deepEqual(encoded[frame], expected, `frame ${frame}`); assert.notDeepEqual(encoded[frame], source.data);
      if (frame === 2) assert.deepEqual(canvas.data, source.data, 'the drawing is not changed');
    }
  });
});

test('no finish, or an empty one, encodes the host canvas itself and loads nothing', async () => {
  for (const finish of [undefined, null, {}, { grade: null, lut: null, print: null }]) {
    const mb = fakeMediabunny(), canvas = { width: 8, height: 6 }; let used;
    const Base = mb.CanvasSource; mb.CanvasSource = class extends Base { constructor(...args) { super(...args); used = args[0]; } };
    await encodeCanvasVideo({ mediabunny: mb, canvas, frames: 1, render() {}, finish });
    assert.equal(used, canvas);
    assert.equal(await createVideoFinisher(canvas, finish), null);
  }
});

test('a shared processor is used and kept; an own one is freed; bad finishes are named and never retried on the recorder', async () => {
  await withDocument(async made => {
    const canvas = pixelCanvas(8, 6); let destroyed = 0, sent = 0;
    const pixels = { backend: 'webgpu', frame: async (source, options) => { assert.equal(source, canvas); assert.equal(options.target, made.at(-1)); sent++; }, destroy: () => { destroyed++; } };
    await encodeCanvasVideo({ mediabunny: fakeMediabunny(), canvas, frames: 4, render() {}, finish: { print: 'riso', pixels } });
    assert.deepEqual([sent, destroyed], [4, 0]); assert.equal(made.at(-1).width, 0, 'the finish canvas is released');
    const stack = recordingStack(), probe = { engine: 'webcodecs', container: 'mp4', videoCodec: 'avc', audioCodec: null, recorderType: 'video/webm' };
    const lost = { ...pixels, frame: async () => { throw new Error('out of memory'); } }, mb = fakeMediabunny();
    await assert.rejects(exportCanvasVideo({ probe, mediabunny: mb, canvas, frames: 2, render() {}, finish: { grade: 'warm', pixels: lost }, env: stack.env, timers: stack.timers }), error => error instanceof VideoExportError && error.code === 'finish-failed' && /out of memory/.test(error.message));
    assert.equal(mb.log.at(-1)[0], 'cancel'); assert.ok(!stack.recorder, 'a failed finish does not restart on the recorder');
    await assert.rejects(encodeCanvasVideo({ mediabunny: fakeMediabunny(), canvas, frames: 1, render() {}, finish: { grade: 'no such grade' } }), { code: 'finish-failed' });
    for (const finish of ['warm', [], { glow: 1 }, { grade: 'warm', pixels: {} }, { grade: 'warm', overlay: 'words' }]) await assert.rejects(encodeCanvasVideo({ mediabunny: fakeMediabunny(), canvas, frames: 1, render() {}, finish }), TypeError);
    const controller = new AbortController(), stopping = { ...pixels, frame: async () => { controller.abort(new Error('user left')); throw new Error('user left'); } };
    await assert.rejects(encodeCanvasVideo({ mediabunny: fakeMediabunny(), canvas, frames: 2, render() {}, signal: controller.signal, finish: { grade: 'warm', pixels: stopping } }), { name: 'AbortError' });
  });
});

test('the recorder records the finished canvas, and refuses a finish that cannot keep up before it starts', async () => {
  const stack = recordingStack(), order = [];
  await withDocument(async made => {
    const canvas = pixelCanvas(8, 6, { captureStream: () => { throw new Error('the plain canvas must not be recorded'); } });
    const pixels = cost => ({ backend: 'cpu', frame: async () => { stack.clock.now += cost; order.push('finish'); } });
    const result = await recordCanvasVideo({ canvas, frames: 4, fps: 30, render: frame => { order.push(`draw ${frame}`); }, env: stack.env, timers: stack.timers, finish: { print: 'riso', pixels: pixels(10) } });
    assert.equal(result.engine, 'recorder'); assert.equal(made.length, 1);
    assert.deepEqual(order, ['draw 0', 'finish', 'draw 1', 'finish', 'draw 2', 'finish', 'draw 3', 'finish']);
    const starts = stack.log.filter(([kind]) => kind === 'start').length;
    await assert.rejects(recordCanvasVideo({ canvas, frames: 4, fps: 30, render() {}, env: stack.env, timers: stack.timers, finish: { print: 'riso', pixels: pixels(50) } }), { code: 'finish-too-slow' });
    assert.equal(stack.log.filter(([kind]) => kind === 'start').length, starts, 'nothing was recorded');
  }, () => ({ captureStream: rate => stack.canvas.captureStream(rate) }));
});

test('an overlay is drawn after the finish on every frame, untouched by the print look, and never piles up', async () => {
  await withDocument(async made => {
    const canvas = pixelCanvas(8, 6), encoded = [], seen = [], mb = fakeMediabunny();
    mb.CanvasSource.prototype.add = async function (timestamp, duration) { this.frames.push(1); encoded.push({ data: this.canvas.data.slice(), timestamp, duration }); };
    const print = { look: 'bayer', scale: 1 };
    // A bar that moves one column a frame: a bar left over from an earlier frame would show.
    await encodeCanvasVideo({ mediabunny: mb, canvas, frames: 3, fps: 30, render: frame => paint(canvas, frame), finish: { print, overlay: async (ctx, frame, seconds) => { seen.push([frame, seconds]); await null; ctx.fillRect(frame, 0, 1, 6); } } });
    assert.deepEqual(seen, [[0, 0], [1, 1 / 30], [2, 2 / 30]]); assert.equal(made.length, 1);
    for (let frame = 0; frame < 3; frame++) {
      const source = pixelCanvas(8, 6); paint(source, frame);
      const expected = source.data.slice(); printPixels(expected, 8, 6, print, expected);
      for (let row = 0; row < 6; row++) expected.set([255, 255, 255, 255], (row * 8 + frame) * 4);
      assert.deepEqual(encoded[frame], { data: expected, timestamp: frame / 30, duration: 1 / 30 }, `frame ${frame}`);
      if (frame === 2) assert.deepEqual(canvas.data, source.data, 'the drawing has no overlay');
    }
  });
});

test('an overlay alone keeps the picture as it is and loads no processor; a failing one stops the export by name', async () => {
  await withDocument(async () => {
    const canvas = pixelCanvas(8, 6); paint(canvas, 1);
    const pixels = { backend: 'webgpu', frame: async () => { throw new Error('not needed'); } };
    const finisher = await createVideoFinisher(canvas, { pixels, overlay: ctx => ctx.fillRect(0, 0, 1, 1) });
    await finisher.apply(); assert.equal(finisher.backend, 'cpu');
    const expected = canvas.data.slice(); expected.set([255, 255, 255, 255], 0);
    assert.deepEqual(finisher.canvas.data, expected);
    finisher.close(); assert.equal(finisher.canvas.width, 0);
    const mb = fakeMediabunny();
    await assert.rejects(encodeCanvasVideo({ mediabunny: mb, canvas, frames: 2, render() {}, finish: { overlay() { throw new Error('no font'); } } }), { code: 'finish-failed', message: /no font/ });
    assert.equal(mb.log.at(-1)[0], 'cancel');
  });
});

test('a recording times the overlay with the finish and gives it the frame it belongs to', async () => {
  const stack = recordingStack(), seen = [];
  await withDocument(async () => {
    const canvas = pixelCanvas(8, 6, { captureStream: () => { throw new Error('the plain canvas must not be recorded'); } }), pixels = { backend: 'cpu', frame: async () => {} };
    const record = (cost, note = () => {}) => recordCanvasVideo({ canvas, frames: 3, fps: 30, render() {}, env: stack.env, timers: stack.timers, finish: { print: 'riso', pixels, overlay: (_, frame, seconds) => { stack.clock.now += cost; note([frame, seconds]); } } });
    await record(5, call => seen.push(call));
    assert.deepEqual(seen, [[0, 0], [1, 1 / 30], [2, 2 / 30]]);
    await assert.rejects(record(50), { code: 'finish-too-slow' });
  }, () => ({ captureStream: rate => stack.canvas.captureStream(rate) }));
});

test('a live finisher films finished frames only, skips a call while one is in progress and keeps words on top', async () => {
  const stack = recordingStack(), made = [], seen = [], print = { look: 'bayer', scale: 1 };
  const createCanvas = (width, height) => { const canvas = pixelCanvas(width, height, { captureStream: rate => stack.canvas.captureStream(rate) }); made.push(canvas); return canvas; };
  let hold = null;
  const pixels = { backend: 'cpu', frame: async (source, { target, print: look }) => { await hold; const data = source.data.slice(); printPixels(data, 8, 6, look, data); target.data.set(data); } };
  const live = await createLiveFinisher({ width: 8, height: 6, fps: 30, createCanvas, timers: stack.timers, render: (_, frame, seconds) => { seen.push([frame, seconds]); paint(made[0], frame); }, finish: { print, pixels, overlay: (ctx, frame) => ctx.fillRect(frame, 0, 1, 6) } });
  assert.deepEqual([made.length, live.canvas === made[1], live.frames, live.dropped, live.backend], [2, true, 0, 0, 'cpu']);
  assert.equal(stack.log.length, 0, 'nothing is captured during the speed check');
  const stream = live.captureStream(); assert.equal(stream.getVideoTracks().length, 1); assert.deepEqual(stack.log, [['capture', 0]]);
  const pushes = () => stack.log.filter(([kind]) => kind === 'push').length;
  assert.equal(await live.draw(2), true); assert.equal(pushes(), 1);
  let open; hold = new Promise(resolve => { open = resolve; });
  const slow = live.draw(2.03); assert.equal(await live.draw(2.07), false, 'the loop goes on without waiting');
  assert.deepEqual([pushes(), live.dropped], [1, 1], 'an unfinished frame is never filmed'); open(); assert.equal(await slow, true);
  assert.deepEqual([pushes(), live.frames, live.dropped], [2, 2, 1]); assert.deepEqual(seen, [[0, 0], [0, 2], [1, 2.03]], 'the skipped frame was not drawn over the one in progress');
  const source = pixelCanvas(8, 6); paint(source, 1); const expected = source.data.slice(); printPixels(expected, 8, 6, print, expected);
  for (let row = 0; row < 6; row++) expected.set([255, 255, 255, 255], (row * 8 + 1) * 4);
  assert.deepEqual(live.canvas.data, expected);
  live.close(); live.close(); assert.ok(made.every(canvas => canvas.width === 0 && canvas.height === 0)); assert.equal(await live.draw(3), false);
  assert.throws(() => live.captureStream(), { code: 'recorder-missing' });
});

test('a live finisher refuses a slow finish, and a cancel releases both canvases, even in the middle of a frame', async () => {
  const stack = recordingStack(), made = [], createCanvas = (width, height) => { const canvas = pixelCanvas(width, height); made.push(canvas); return canvas; };
  const released = () => made.length === 2 && made.every(canvas => canvas.width === 0);
  const base = { width: 8, height: 6, fps: 30, createCanvas, timers: stack.timers, render() {} };
  const pixels = task => ({ backend: 'cpu', frame: task });
  await assert.rejects(createLiveFinisher({ ...base, finish: { print: 'riso', pixels: pixels(async () => { stack.clock.now += 50; }) } }), { code: 'finish-too-slow' }); assert.ok(released());
  made.length = 0; let first = true; // The first frame compiles shaders; only a finish that stays slow is refused.
  (await createLiveFinisher({ ...base, finish: { print: 'riso', pixels: pixels(async () => { stack.clock.now += first ? 400 : 5; first = false; }) } })).close(); assert.ok(released());
  made.length = 0; const setup = new AbortController();
  await assert.rejects(createLiveFinisher({ ...base, signal: setup.signal, finish: { print: 'riso', pixels: pixels(async () => { setup.abort(); }) } }), { name: 'AbortError' }); assert.ok(released());
  made.length = 0; const controller = new AbortController(); let hold = null, open;
  const live = await createLiveFinisher({ ...base, signal: controller.signal, finish: { print: 'riso', pixels: pixels(() => hold) } });
  hold = new Promise(resolve => { open = resolve; }); const drawing = live.draw(1); await Promise.resolve();
  controller.abort(); assert.equal(made[0].width, 8, 'the frame in progress keeps its canvases'); open();
  assert.equal(await drawing, false); assert.ok(released());
  made.length = 0; const failing = { ...base, finish: { overlay() { if (failing.broken) throw new Error('no font'); } } }, broken = await createLiveFinisher(failing);
  failing.broken = true; await assert.rejects(broken.draw(1), { code: 'finish-failed', message: /no font/ }); broken.close(); assert.ok(released());
  assert.equal(await createLiveFinisher({ ...base, finish: {} }), null);
  await assert.rejects(createLiveFinisher({ ...base, render: null, finish: { print: 'riso' } }), TypeError); await assert.rejects(createLiveFinisher({ ...base, width: 7 }), RangeError);
});
