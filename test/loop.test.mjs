import assert from 'node:assert/strict';
import test from 'node:test';
import { LOOP_DEFAULTS, LOOP_LENGTHS, LOOP_SEAMS, createLoopRenderer, describeLoop, drawLoopTimeline, findLoop, loopCrossfadeFor, loopFrameAt, loopRecipeSettings, loopRunOutput, planVideoLoop, renderLoopFrame } from '../src/loop.mjs';
import { createRunHistory, createRunRecord, parseRunRecord } from '../src/run-record.mjs';
import { AGENT_CATALOG, getAgentInputPolicy, getAgentTemplate, validateAgentWorkspace } from '../src/index.mjs';
import { getAgentFieldRoles } from '../src/form-schema.mjs';
import { describeAgentOutput } from '../src/accessibility.mjs';
import { createVideoFinisher } from '../src/video-export.mjs';
import { createGpuPixelProcessor } from '../src/gpu-pixels.mjs';
import { filmLut } from '../src/lut.mjs';

const W = 64, H = 36;
/** A checkered stage with a bright ball at (cx, cy) in pixels. */
function ball(cx, cy, width = W, height = H) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4, inside = Math.hypot(x - cx, y - cy) < 6, base = 40 + ((x >> 2) + (y >> 2)) % 2 * 30;
    data[o] = inside ? 240 : base; data[o + 1] = inside ? 200 : base; data[o + 2] = 90; data[o + 3] = 255;
  }
  return data;
}
const orbit = period => t => ball(32 + 18 * Math.cos(2 * Math.PI * t / period), 18 + 10 * Math.sin(2 * Math.PI * t / period));
// A triangle wave: the ball passes every spot twice a period, once each way.
const swing = period => t => { const phase = (t / period) % 1; return ball(10 + 44 * (phase < 0.5 ? phase * 2 : 2 - phase * 2), 18); };
// A seeded, never-repeating texture that keeps sliding: no two moments a second apart look alike.
function drift(t) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x + t * 23, v = y + t * 7, o = (y * W + x) * 4, n = Math.sin(u * 0.37 + Math.sin(v * 0.11) * 4) * Math.cos(v * 0.29 - u * 0.013 * t) + Math.sin((u * u) * 0.0009 + v * 0.5);
    data[o] = 128 + 60 * n; data[o + 1] = 120 - 50 * n; data[o + 2] = 90 + 40 * Math.sin(u * 0.05); data[o + 3] = 255;
  }
  return data;
}
const clip = (picture, seconds = 8, fps = 10) => Array.from({ length: Math.round(seconds * fps) }, (_, i) => ({ time: i / fps, data: picture(i / fps), width: W, height: H }));

test('a periodic clip finds its true period, not a multiple, and needs no crossfade', () => {
  for (const period of [1.2, 1.7, 2.5]) {
    const loop = findLoop(clip(orbit(period)), { minSeconds: 0.8, maxSeconds: 6 });
    assert.ok(Math.abs(loop.period - period) < 1e-6, `period ${period}: found ${loop.period}`);
    assert.equal(loop.crossfade, 0); assert.equal(loop.needsCrossfade, false); assert.equal(loop.duration, loop.period);
    assert.ok(loop.score > 0.99 && loop.seam > 0.99 && loop.motion > 0.99, `period ${period}: score ${loop.score}`);
    assert.ok(Math.abs(loop.end - loop.start - loop.period) < 1e-6); assert.equal(loop.endFrame - loop.startFrame, Math.round(period * 10));
  }
  // An 8 s clip of a 1.7 s orbit does not end where it began; repeating all of it would jump.
  const loop = findLoop(clip(orbit(1.7)));
  assert.ok(loop.wholeClip < loop.score - 0.1, `whole clip ${loop.wholeClip} vs loop ${loop.score}`);
  assert.ok(Object.isFrozen(loop) && Object.isFrozen(loop.candidates));
});

test('motion continuity: the same spot moving the other way is not a loop', () => {
  // Half a swing brings the ball back to every position, but heading the other way; only the full swing loops.
  const loop = findLoop(clip(swing(2)), { minSeconds: 0.5, maxSeconds: 3 });
  assert.equal(loop.period, 2);
  assert.ok(loop.motion > 0.99);
  const half = findLoop(clip(swing(2)), { minSeconds: 0.5, maxSeconds: 1.5, crossfade: 'never' });
  assert.ok(half.motion < loop.motion - 0.05, `half swing motion ${half.motion} vs full ${loop.motion}`);
});

test('a clip that never repeats asks for a crossfade, within bounds; seam rules force or forbid it', () => {
  const loop = findLoop(clip(drift), { minSeconds: 1, maxSeconds: 6 });
  assert.ok(loop.score < LOOP_DEFAULTS.cleanSeam, `score ${loop.score}`);
  assert.equal(loop.needsCrossfade, true);
  assert.ok(loop.crossfade >= LOOP_DEFAULTS.minCrossfade && loop.crossfade <= Math.min(LOOP_DEFAULTS.maxCrossfade, loop.period / 3) + 1e-9);
  assert.ok(Math.abs(loop.duration - (loop.period - loop.crossfade)) < 1e-6);
  assert.equal(findLoop(clip(drift), { crossfade: 'never' }).crossfade, 0);
  assert.ok(findLoop(clip(orbit(1.7)), { crossfade: 'always' }).crossfade > 0);
  // The length grows with how far the seam falls short.
  assert.equal(loopCrossfadeFor(0.95, 3), 0);
  assert.ok(loopCrossfadeFor(0.85, 3) < loopCrossfadeFor(0.6, 3));
  assert.equal(loopCrossfadeFor(0.2, 3), LOOP_DEFAULTS.maxCrossfade);
  assert.equal(loopCrossfadeFor(0.2, 0.9), 0.3);
  assert.equal(loopCrossfadeFor(0.2, 3, { crossfade: 'never' }), 0);
});

test('the loop wraps seamlessly: the last output frame blends fully into the first', () => {
  const loop = findLoop(clip(drift));
  const first = loopFrameAt(loop, 0), last = loopFrameAt(loop, loop.duration - 1e-6);
  assert.equal(first.mix, 0); assert.equal(first.b, null);
  assert.ok(Math.abs(first.a - (loop.start + loop.crossfade)) < 1e-6);
  assert.ok(last.mix > 0.999 && Math.abs(last.b - first.a) < 1e-5, 'at the seam the blend already shows the loop start');
  assert.ok(Math.abs(last.a - loop.end) < 1e-5);
  // Halfway through the blend it is half and half; times wrap in both directions.
  const mid = loopFrameAt(loop, loop.duration - loop.crossfade / 2);
  assert.ok(Math.abs(mid.mix - 0.5) < 1e-5);
  assert.deepEqual(loopFrameAt(loop, loop.duration * 3 + 0.25), loopFrameAt(loop, 0.25));
  assert.equal(loopFrameAt(loop, -0.25).a, loopFrameAt(loop, loop.duration - 0.25).a);
  // A clean loop never blends.
  const clean = findLoop(clip(orbit(1.7)));
  for (let t = 0; t < clean.duration; t += 0.05) assert.equal(loopFrameAt(clean, t).mix, 0);
});

test('bad input is refused with plain errors', () => {
  assert.throws(() => findLoop([]), TypeError);
  assert.throws(() => findLoop([{ data: new Uint8ClampedArray(4), width: 2, height: 2 }, ...clip(drift, 1)]), TypeError);
  assert.throws(() => findLoop([...clip(drift, 1), { data: new Uint8ClampedArray(8 * 8 * 4), width: 8, height: 8 }]), RangeError);
  assert.throws(() => findLoop(clip(drift, 1), { minSeconds: 3 }), /shorter than the shortest loop/);
  assert.throws(() => findLoop(clip(drift, 2), { crossfade: 'sometimes' }), RangeError);
  assert.throws(() => loopFrameAt({}, 0), TypeError);
});

/** A 2D context that records draws and the alpha each was drawn at. */
function fakeContext(width, height) {
  const calls = [];
  let last = null;
  const ctx = { canvas: { width, height }, calls, fillStyle: '', globalAlpha: 1,
    drawImage(source, ...args) { calls.push(['drawImage', source, ctx.globalAlpha, ...args]); last = source.picture?.() ?? null; },
    getImageData(x, y, w, h) { return { data: last?.data ?? new Uint8ClampedArray(w * h * 4) }; },
    fillRect(...args) { calls.push(['fillRect', ctx.fillStyle, ...args]); }, save() { calls.push(['save']); }, restore() { calls.push(['restore']); } };
  return ctx;
}
const fakeCanvas = () => { const canvas = { width: 0, height: 0 }; canvas.getContext = () => (canvas.ctx ??= fakeContext(canvas.width, canvas.height)); return canvas; };

test('renderLoopFrame fills the canvas with a, then lays b over it at the mix', () => {
  const ctx = fakeContext(720, 720), a = { videoWidth: 1280, videoHeight: 720 }, b = { width: 720, height: 720 };
  renderLoopFrame(ctx, { a });
  assert.deepEqual(ctx.calls[0], ['drawImage', a, 1, 280, 0, 720, 720, 0, 0, 720, 720]); // cover: the centre square
  ctx.calls.length = 0;
  assert.deepEqual(renderLoopFrame(ctx, { a, b, mix: 0.25 }, { fit: 'contain' }), { mix: 0.25 });
  assert.deepEqual(ctx.calls.map(call => call.slice(0, 3)), [['drawImage', a, 1], ['drawImage', b, 0.25]]);
  assert.deepEqual(ctx.calls[0].slice(3), [0, 0, 1280, 720, 0, 157.5, 720, 405]); // contain: letterboxed
  assert.equal(ctx.globalAlpha, 1, 'alpha is restored');
  ctx.calls.length = 0;
  renderLoopFrame(ctx, { a, b, mix: 0 });
  assert.equal(ctx.calls.length, 1, 'no blend at mix 0');
  assert.throws(() => renderLoopFrame(ctx, {}), TypeError);
  assert.throws(() => renderLoopFrame(ctx, { a: { width: 0, height: 0 } }), RangeError);
});

test('the timeline marks the loop span, both blend zones, the seam and the playhead', () => {
  const loop = findLoop(clip(drift));
  const ctx = fakeContext(800, 40);
  const marks = drawLoopTimeline(ctx, loop, { x: 0, y: 10, width: 800, height: 12, time: 0, sourceDuration: 8 });
  assert.ok(Math.abs(marks.span.x - loop.start / 8 * 800) < 1e-6 && Math.abs(marks.span.width - loop.period / 8 * 800) < 1e-6);
  assert.ok(marks.fadeIn && marks.fadeOut && Math.abs(marks.fadeOut.x + marks.fadeOut.width - marks.seamX) < 0.01);
  assert.equal(marks.seamX, Math.round(loop.end / 8 * 800 * 100) / 100);
  assert.equal(marks.headX, Math.round((loop.start + loop.crossfade) / 8 * 800 * 100) / 100);
  assert.deepEqual(ctx.calls.filter(call => call[0] === 'fillRect').map(call => call[1]), ['rgba(255, 255, 255, 0.14)', '#f4d58d', '#b98a3e', '#b98a3e', '#ff8a7a', '#ffffff']);
  const clean = drawLoopTimeline(fakeContext(800, 40), findLoop(clip(orbit(1.7))), { width: 800, sourceDuration: 8 });
  assert.equal(clean.fadeIn, null);
  assert.throws(() => drawLoopTimeline(ctx, loop, { width: 800, sourceDuration: 1 }), RangeError);
});

test('the Perfect Loop template is a reviewed frame workspace: one video, no WebGL, no sound', () => {
  const tool = getAgentTemplate('perfect-loop');
  assert.deepEqual(tool.workspace, { kind: 'frame', operation: 'loop' });
  assert.equal(tool.executionKind, 'browser-interactive'); assert.equal(tool.category, 'video');
  assert.deepEqual(validateAgentWorkspace(tool.workspace), []);
  assert.deepEqual(tool.fields.map(field => [field.id, field.options]), [['length', Object.keys(LOOP_LENGTHS)], ['seam', Object.keys(LOOP_SEAMS)]]);
  assert.deepEqual(getAgentFieldRoles(tool), { length: 'engine', seam: 'engine' });
  const policy = getAgentInputPolicy('perfect-loop');
  assert.equal(policy.minFiles, 1); assert.equal(policy.maxFiles, 1); assert.doesNotMatch(policy.accept, /image/);
  assert.deepEqual(policy.needs, ['canvas']); assert.deepEqual(policy.optional, ['media-recorder']);
  assert.equal(AGENT_CATALOG.filter(agent => agent.workspace.kind === 'frame').length, 3);
  assert.match(describeAgentOutput('perfect-loop', { length: 'short', seam: 'hard cut' }), /^Perfect Loop/);
});

test('recipe values map to search settings, and every saved choice finds a loop', () => {
  assert.deepEqual(loopRecipeSettings(), { minSeconds: 2, maxSeconds: 6, crossfade: 'auto' });
  assert.deepEqual(loopRecipeSettings({ length: 'short', seam: 'hard cut' }), { minSeconds: 0.8, maxSeconds: 3, crossfade: 'never' });
  assert.deepEqual(loopRecipeSettings({ length: 'forever', seam: 'spin', crossfade: 'always' }), { minSeconds: 2, maxSeconds: 6, crossfade: 'always' });
  assert.deepEqual(loopRecipeSettings({ length: '__proto__', seam: 'constructor' }), { minSeconds: 2, maxSeconds: 6, crossfade: 'auto' });
  const frames = clip(orbit(2.5), 12);
  for (const length of Object.keys(LOOP_LENGTHS)) for (const seam of Object.keys(LOOP_SEAMS)) {
    const settings = loopRecipeSettings({ length, seam }), loop = findLoop(frames, settings);
    assert.ok(loop.period >= settings.minSeconds - 1e-9 && loop.period <= settings.maxSeconds + 1e-9, `${length}/${seam}: ${loop.period}`);
  }
  assert.match(describeLoop(findLoop(frames, loopRecipeSettings({}))), /^A 2\.5 s loop from .+: the seam matches 100%, so it repeats with a clean cut\.$/);
  assert.match(describeLoop(findLoop(clip(drift))), /crossfade hides the jump\.$/);
});

test('a run record carries the loop score as output: the same words after storage, never in the hash', () => {
  const clean = findLoop(clip(orbit(2.5), 12), loopRecipeSettings({})), blended = findLoop(clip(drift));
  const record = loop => createRunRecord({ templateId: 'perfect-loop', settings: { length: 'medium', seam: 'crossfade when needed' }, sdkVersion: '0.7.0', output: loop && loopRunOutput(loop) });
  assert.equal(record(clean).hash, record(blended).hash); assert.equal(record(clean).hash, record().hash);
  const history = createRunHistory(), reopened = createRunHistory();
  history.add(record(blended)); reopened.fromJSON(JSON.stringify(history.toJSON()));
  assert.equal(describeLoop(reopened.list()[0].record.output), describeLoop(blended));
  assert.deepEqual(parseRunRecord(JSON.stringify(record(clean))).output, loopRunOutput(clean));
  assert.equal(describeLoop(clean, { short: true }), '100% · clean cut');
  assert.match(describeLoop(loopRunOutput(blended), { short: true }), /^\d{1,3}% · 0\.\d s crossfade$/);
  // A record from another tool, or one without a score, is refused rather than described as "NaN%".
  for (const bad of [undefined, { kind: 'snapshot' }, { ...loopRunOutput(clean), score: undefined }]) assert.throws(() => describeLoop(bad), TypeError);
  assert.throws(() => loopRunOutput({ ...clean, score: NaN }), TypeError);
});

/** A video element stand-in: seeking fires `seeked` on a later task; `picture(time)` is what it shows. */
function fakeVideo({ width = 1280, height = 720, duration = 6, picture = () => null } = {}) {
  const video = new EventTarget();
  let current = 0;
  Object.assign(video, { videoWidth: width, videoHeight: height, duration, readyState: 4, seeking: false, seeks: [] });
  Object.defineProperty(video, 'currentTime', { get: () => current, set: value => {
    current = value; video.seeks.push(value); video.seeking = true;
    setTimeout(() => { video.seeking = false; video.dispatchEvent(new Event('seeked')); }, 0);
  } });
  video.picture = () => picture(current);
  return video;
}

test('planVideoLoop samples a video by seeking and finds its period', async () => {
  const video = fakeVideo({ width: 1280, height: 720, duration: 6, picture: time => ({ data: orbit(1.5)(Math.round(time * 1000 - 50) / 1000) }) });
  const events = [];
  const canvas = { width: 0, height: 0, getContext() { return fakeContext(W, H); } };
  const loop = await planVideoLoop(video, { maxSide: 64, minSeconds: 1, maxSeconds: 4, canvas, onProgress: event => events.push(event) });
  assert.equal(video.seeks.length, 60);
  assert.ok(Math.abs(loop.period - 1.5) < 1e-6, `period ${loop.period}`);
  assert.equal(loop.crossfade, 0);
  assert.ok(events.some(event => event.stage === 'analyze' && event.message === 'Looking for the loop'));
  assert.equal(events.at(-1).stage, 'plan');
  await assert.rejects(planVideoLoop(fakeVideo({ duration: 61 })), RangeError);
  const stop = new AbortController(); stop.abort();
  await assert.rejects(planVideoLoop(fakeVideo(), { canvas, signal: stop.signal }), { name: 'AbortError' });
});

test('the export renderer seeks each frame once, or twice to blend across the seam', async () => {
  const loop = findLoop(clip(drift));
  const video = fakeVideo({ duration: 8 }), out = fakeContext(640, 360), scratch = fakeCanvas();
  const renderer = createLoopRenderer({ loop, video, context: out, fps: 30, scratch });
  assert.equal(renderer.frames, Math.round(loop.duration * 30));
  await renderer.render(0, 0);
  assert.equal(video.seeks.length, 1); assert.ok(Math.abs(video.seeks[0] - loopFrameAt(loop, 1 / 60).a) < 1e-6);
  const last = renderer.frames - 1, at = loopFrameAt(loop, last / 30 + 1 / 60);
  assert.ok(at.mix > 0);
  video.seeks.length = 0; out.calls.length = 0;
  await renderer.render(last, last / 30);
  assert.deepEqual(video.seeks.map(time => Math.round(time * 1e6) / 1e6), [at.b, at.a].map(time => Math.round(time * 1e6) / 1e6), 'blend frame first, then the main frame');
  assert.deepEqual(out.calls.map(call => [call[1] === scratch, call[2]]), [[false, 1], [true, at.mix]]);
  assert.equal(scratch.width, 640); assert.equal(scratch.height, 360);
  assert.equal(createLoopRenderer({ loop, video, context: out, fps: 30, repeats: 3 }).frames, Math.round(loop.duration * 90));
  const stop = new AbortController(); stop.abort();
  await assert.rejects(createLoopRenderer({ loop, video, context: out, signal: stop.signal }).render(0, 0), { name: 'AbortError' });
  assert.throws(() => createLoopRenderer({ loop, video: { duration: 0 }, context: out }), RangeError);
});

/** A 2D canvas that really holds W × H pixels, so a finished loop is judged on its bytes. */
function pixelCanvas() {
  const data = new Uint8ClampedArray(W * H * 4), canvas = { width: W, height: H, data };
  const ctx = { canvas, globalAlpha: 1, save() {}, restore() {}, clearRect() { data.fill(0); },
    drawImage(source) { const from = source.picture?.() ?? source.data, alpha = ctx.globalAlpha; for (let i = 0; i < data.length; i++) data[i] = from[i] * alpha + data[i] * (1 - alpha); },
    getImageData: () => ({ data: data.slice(), width: W, height: H }), putImageData(image) { data.set(image.data); } };
  canvas.getContext = () => ctx;
  return canvas;
}
/** Every frame of `loop`, drawn as an export draws it and finished; `repeats` plays it again. */
async function finishedLoop(picture, loop, finish, repeats = 1) {
  const canvas = pixelCanvas(), video = fakeVideo({ width: W, height: H, duration: 8, picture }), pixels = await createGpuPixelProcessor({ gpu: null });
  const renderer = createLoopRenderer({ loop, video, context: canvas.getContext('2d'), fps: 30, repeats, scratch: pixelCanvas() });
  const finisher = await createVideoFinisher(canvas, { ...finish, pixels }, { createCanvas: pixelCanvas }), frames = [];
  for (let frame = 0; frame < renderer.frames; frame++) { await renderer.render(frame, frame / 30); await finisher.apply(frame, frame / 30); frames.push(finisher.canvas.data.slice()); }
  return frames;
}
const change = (a, b) => { let sum = 0; for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]); return sum / a.length; };
const seamAgainstRest = frames => ({ seam: change(frames.at(-1), frames[0]), rest: Math.max(...frames.slice(1).map((frame, index) => change(frames[index], frame))) });
const FINISHES = { film: { grade: 'warm', lut: filmLut('golden'), amount: 0.7 }, riso: { print: { look: 'riso', scale: 2 } }, halftone: { print: { look: 'halftone', scale: 2 } }, dither: { print: { look: 'bayer', scale: 2 } } };

test('a finished loop still closes: the seam changes no more than any other frame, and a second time through is identical', async () => {
  const clean = findLoop(clip(orbit(1.5))), found = findLoop(clip(drift), { minSeconds: 1, maxSeconds: 2 });
  // A whole number of frames, so the second time through asks for exactly the same moments.
  const blended = { ...found, crossfade: 0.3, duration: found.period - 0.3 };
  assert.equal(clean.crossfade, 0); assert.ok(found.crossfade > 0);
  for (const [name, finish] of Object.entries(FINISHES)) for (const [picture, loop] of [[orbit(1.5), clean], [drift, blended]]) {
    const frames = await finishedLoop(picture, loop, finish, 2), once = frames.length / 2, label = `${name}, ${loop.crossfade ? 'crossfade' : 'clean cut'}`;
    const { seam, rest } = seamAgainstRest(frames.slice(0, once));
    assert.ok(rest > 0 && seam <= rest, `${label}: the seam changes ${seam}, other frames at most ${rest}`);
    // Grain that moved with the frame number would show here.
    for (let frame = 0; frame < once; frame++) assert.deepEqual(frames[frame + once], frames[frame], `${label}: frame ${frame} the second time`);
  }
  // The measure does see a jump: the same clip cut without its crossfade.
  const { seam, rest } = seamAgainstRest(await finishedLoop(drift, { ...blended, crossfade: 0, duration: blended.period }, FINISHES.riso));
  assert.ok(seam > rest, `a hard cut jumps: ${seam} against ${rest}`);
});
