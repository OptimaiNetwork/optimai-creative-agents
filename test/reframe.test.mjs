import assert from 'node:assert/strict';
import test from 'node:test';
import { REFRAME_ASPECTS, REFRAME_DEFAULTS, REFRAME_LIMITS, drawReframedFrame, planReframe, reframeOutputSize, reframeWindowAt, resolveReframeAspect } from '../src/reframe.mjs';

/** A flat grey scene with a saturated, detailed subject in `box` (fractions of the frame). */
function scene(width, height, box, background = [118, 124, 120, 255]) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = box && x >= box.x * width && x < (box.x + box.width) * width && y >= box.y * height && y < (box.y + box.height) * height;
    pixels.set(inside ? ((x + y) % 4 < 2 ? [236, 78, 52, 255] : [252, 214, 96, 255]) : background, (y * width + x) * 4);
  }
  return pixels;
}

const W = 96, H = 54;
const frame = (box, time, background) => ({ data: scene(W, H, box, background), width: W, height: H, time });
const holds = (window, box) => window.x <= box.x + 1e-6 && window.x + window.width >= box.x + box.width - 1e-6 && window.y <= box.y + 1e-6 && window.y + window.height >= box.y + box.height - 1e-6;
// A seeded texture standing in for a busy real scene (one colour family per seed).
function texture(width, height, seed, shift = 0) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x + shift, o = (y * width + x) * 4, wave = Math.sin(u * 0.21 + seed) * Math.cos(y * 0.17 - seed * 2) + Math.sin((u + y) * 0.05 * seed);
    data[o] = 128 + 90 * wave * (seed % 2 ? 1 : -0.4); data[o + 1] = 110 + 70 * Math.sin(u * 0.07 + y * 0.03 + seed); data[o + 2] = 140 - 80 * wave; data[o + 3] = 255;
  }
  return { data, width, height };
}

test('aspects resolve from presets, "w:h" strings and numbers', () => {
  assert.equal(resolveReframeAspect('9:16'), 9 / 16);
  assert.equal(resolveReframeAspect('4:5'), 0.8);
  assert.equal(resolveReframeAspect('1:1'), 1);
  assert.equal(resolveReframeAspect('2:3'), 2 / 3);
  assert.equal(resolveReframeAspect(0.5), 0.5);
  assert.deepEqual(Object.keys(REFRAME_ASPECTS), ['9:16', '4:5', '1:1']);
  for (const bad of ['tall', '0:4', -1, '9:16:1']) assert.throws(() => resolveReframeAspect(bad), RangeError);
});

test('a moving subject stays inside the vertical crop in at least 95% of frames', () => {
  const paths = {
    glide: t => 0.08 + 0.8 * t / 8,
    sway: t => 0.5 + 0.36 * Math.sin(t * 1.3),
    dash: t => 0.1 + 0.78 * Math.min(1, t / 2.5),
    back: t => t < 4 ? 0.85 - 0.18 * t : 0.13 + 0.18 * (t - 4),
  };
  for (const [name, at] of Object.entries(paths)) for (const aspect of ['9:16', '4:5', '1:1']) {
    const boxes = [], frames = [];
    for (let i = 0; i < 80; i++) { const t = i / 10, box = { x: at(t) - 0.04, y: 0.35, width: 0.08, height: 0.3 }; boxes.push(box); frames.push(frame(box, t)); }
    const plan = planReframe(frames, { aspect });
    assert.equal(plan.axis, 'x'); assert.equal(plan.shots, 1); assert.deepEqual(plan.cuts, []);
    const inside = plan.windows.filter((window, i) => holds(window, boxes[i])).length / frames.length;
    assert.ok(inside >= 0.95, `${name} at ${aspect}: subject inside ${Math.round(inside * 100)}% of frames.`);
    for (const window of plan.windows) assert.ok(window.x >= 0 && window.x + window.width <= 1 + 1e-6 && window.y === 0 && window.height === 1);
    // The camera never outruns its speed cap (1.5 crops a second by default).
    for (let i = 1; i < plan.windows.length; i++) assert.ok(Math.abs(plan.windows[i].x - plan.windows[i - 1].x) <= 1.5 * plan.windows[i].width * 0.1 + 1e-4);
  }
});

test('a still subject gives a perfectly still crop, even when detection jitters', () => {
  const box = { x: 0.7, y: 0.3, width: 0.1, height: 0.4 };
  const still = planReframe(Array.from({ length: 40 }, (_, i) => frame(box, i / 10)));
  assert.equal(still.moving, 0);
  assert.ok(still.windows.every(window => window.x === still.windows[0].x) && holds(still.windows[0], box));
  // A tracker that wobbles a few percent around the subject stays inside the dead zone.
  const wobble = planReframe(Array.from({ length: 60 }, (_, i) => ({ time: i / 30, subject: { x: 0.62 + 0.012 * Math.sin(i * 2.7), y: 0.5 } })), { sourceWidth: 1920, sourceHeight: 1080 });
  assert.equal(wobble.moving, 0);
  assert.ok(Math.abs(wobble.windows[0].x + wobble.windows[0].width / 2 - 0.62) < 1e-4);
});

test('a hard cut is found and the crop moves to the new shot within one frame', () => {
  const left = { x: 0.1, y: 0.3, width: 0.1, height: 0.4 }, right = { x: 0.8, y: 0.3, width: 0.1, height: 0.4 };
  const frames = Array.from({ length: 40 }, (_, i) => i < 20 ? frame(left, i / 10) : frame(right, i / 10, [40, 52, 96, 255]));
  const plan = planReframe(frames);
  assert.deepEqual(plan.cuts, [20]);
  assert.equal(plan.shots, 2);
  assert.ok(holds(plan.windows[19], left) && holds(plan.windows[20], right), 'The first frame of the new shot already frames its subject.');
  assert.equal(plan.windows[20].shot, 1);
  // Playback never slides across the cut: just before it shows the old shot's window, from it the new one.
  assert.equal(reframeWindowAt(plan, 1.95).x, plan.windows[19].x);
  assert.equal(reframeWindowAt(plan, 2).x, plan.windows[20].x);
  // Explicit marks win: cut: true splits a shot, cut: false keeps one.
  assert.deepEqual(planReframe(frames.map((f, i) => ({ ...f, cut: i === 20 ? false : undefined }))).cuts, []);
  assert.deepEqual(planReframe(frames.map((f, i) => i === 30 ? { ...f, cut: true } : f)).cuts, [20, 30]);
});

test('a camera pan over a busy scene is not mistaken for a cut, but a change of scene is', () => {
  const pan = Array.from({ length: 30 }, (_, i) => ({ ...texture(W, H, 3, i * 2), time: i / 10 }));
  assert.deepEqual(planReframe(pan).cuts, []);
  const swap = Array.from({ length: 30 }, (_, i) => ({ ...texture(W, H, i < 15 ? 3 : 8, i * 2), time: i / 10 }));
  assert.deepEqual(planReframe(swap).cuts, [15]);
});

test('hold mode keeps one crop per shot at the shot’s median subject', () => {
  const frames = Array.from({ length: 30 }, (_, i) => ({ time: i / 10, subject: { x: i < 15 ? 0.3 + 0.004 * i : 0.75, y: 0.5 }, cut: i === 15 ? true : undefined }));
  const plan = planReframe(frames, { mode: 'hold', sourceWidth: 1920, sourceHeight: 1080 });
  assert.equal(plan.mode, 'hold');
  assert.equal(new Set(plan.windows.slice(0, 15).map(w => w.x)).size, 1);
  assert.equal(new Set(plan.windows.slice(15).map(w => w.x)).size, 1);
  assert.ok(Math.abs(plan.windows[0].x + plan.windows[0].width / 2 - 0.328) < 1e-4);
  assert.throws(() => planReframe(frames, { mode: 'zoom', sourceWidth: 16, sourceHeight: 9 }), RangeError);
});

test('faces steer the crop, a portrait source slides vertically, and a matching aspect stays put', () => {
  const faces = planReframe([{ time: 0, faces: [{ x: 0.7, y: 0.2, width: 0.1, height: 0.2 }, { x: 0.5, y: 0.2, width: 0.02, height: 0.04 }] }], { sourceWidth: 1920, sourceHeight: 1080 });
  const centre = faces.windows[0].x + faces.windows[0].width / 2;
  assert.ok(centre > 0.7 && centre < 0.75, 'The larger face pulls hardest.');
  const box = { x: 0.2, y: 0.75, width: 0.6, height: 0.15 };
  const portrait = planReframe([{ data: scene(54, 96, box), width: 54, height: 96, time: 0 }], { aspect: '1:1' });
  assert.equal(portrait.axis, 'y');
  assert.ok(holds(portrait.windows[0], box) && portrait.windows[0].x === 0 && portrait.windows[0].width === 1);
  const same = planReframe([{ time: 0, subject: { x: 0.9, y: 0.9 } }], { aspect: '16:9', sourceWidth: 1920, sourceHeight: 1080 });
  assert.equal(same.axis, null); assert.deepEqual([same.windows[0].x, same.windows[0].width], [0, 1]);
});

test('frames that say nothing hold the last target, and a shot that opens blank starts on its first subject', () => {
  const frames = [{ time: 0 }, { time: 0.1 }, { time: 0.2, subject: { x: 0.8, y: 0.5 } }, { time: 0.3 }, { time: 0.3 }];
  const plan = planReframe(frames, { sourceWidth: 1920, sourceHeight: 1080 });
  assert.ok(plan.windows.every(window => window.x === plan.windows[0].x));
  assert.ok(Math.abs(plan.windows[0].target - 0.8) < 1e-4);
  assert.ok(plan.windows[4].time > plan.windows[3].time, 'Repeated times still move forward.');
  assert.equal(planReframe([{}, {}], { sourceWidth: 160, sourceHeight: 90, fps: 4 }).windows[1].time, 0.25);
});

test('bad input fails clearly', () => {
  assert.throws(() => planReframe([]), TypeError);
  assert.throws(() => planReframe([{ time: 0 }]), RangeError, 'No size anywhere.');
  assert.throws(() => planReframe(Array.from({ length: REFRAME_LIMITS.maxFrames + 1 }, () => ({})), { sourceWidth: 16, sourceHeight: 9 }), RangeError);
  assert.throws(() => reframeWindowAt({}, 0), TypeError);
});

test('reframeWindowAt interpolates between samples and holds the ends', () => {
  const plan = planReframe(Array.from({ length: 11 }, (_, i) => ({ time: i, subject: { x: 0.2 + 0.06 * i, y: 0.5 } })), { sourceWidth: 1920, sourceHeight: 1080, deadZone: 0, maxSpeed: 20, beta: 1000 });
  assert.equal(reframeWindowAt(plan, -1), plan.windows[0]);
  assert.equal(reframeWindowAt(plan, 99), plan.windows[10]);
  const mid = reframeWindowAt(plan, 4.5);
  assert.ok(Math.abs(mid.x - (plan.windows[4].x + plan.windows[5].x) / 2) < 1e-4 && mid.time === 4.5);
});

test('output sizes are even, never upscaled and capped on the long side', () => {
  assert.deepEqual(reframeOutputSize(1920, 1080, '9:16'), { width: 608, height: 1080, crop: { width: 607.5, height: 1080 } });
  assert.deepEqual({ ...reframeOutputSize(3840, 2160, '9:16') }.height, 1920);
  assert.deepEqual([reframeOutputSize(3840, 2160, '4:5', { maxSide: 1350 }).width, reframeOutputSize(3840, 2160, '4:5', { maxSide: 1350 }).height], [1080, 1350]);
  const square = reframeOutputSize(1280, 720, '1:1');
  assert.deepEqual([square.width, square.height], [720, 720]);
  assert.throws(() => reframeOutputSize(0, 720), RangeError);
});

test('drawReframedFrame draws the window from the source onto the canvas', () => {
  const calls = [], ctx = { canvas: { width: 608, height: 1080 }, drawImage: (...args) => calls.push(args) };
  const video = { videoWidth: 1920, videoHeight: 1080 };
  const rect = drawReframedFrame(ctx, video, { x: 0.5, y: 0, width: 0.31641, height: 1 });
  assert.deepEqual(calls[0].slice(1), [960, 0, 1920 * 0.31641, 1080, 0, 0, 608, 1080]);
  assert.equal(rect.x, 960);
  // A window that overhangs the edge is pulled back inside the source.
  drawReframedFrame(ctx, { width: 100, height: 50 }, { x: 0.9, y: 0, width: 0.3, height: 1 }, { dx: 4, dy: 2, dWidth: 30, dHeight: 50 });
  assert.deepEqual(calls[1].slice(1), [70, 0, 30, 50, 4, 2, 30, 50]);
  assert.throws(() => drawReframedFrame(ctx, { videoWidth: 0, videoHeight: 0 }, { x: 0, y: 0, width: 1, height: 1 }), RangeError);
  assert.throws(() => drawReframedFrame({}, video, { x: 0, y: 0, width: 1, height: 1 }), TypeError);
  assert.throws(() => drawReframedFrame(ctx, video, { x: 0 }), TypeError);
});

// ---- D40b: the browser half (sampling a <video>, the comparison preview, export) with mocked media APIs ----
import { REFRAME_FRAMING, REFRAME_SAMPLING, createReframeRenderer, drawReframeComparison, planVideoReframe, prepareReframeExport, reframeRecipeSettings, reframeSampleTimes, sampleReframeFrames } from '../src/reframe.mjs';
import { decodeMediaAudio, seekMedia } from '../src/video-export.mjs';
import { AGENT_CATALOG, getAgentInputPolicy, getAgentTemplate, validateAgentWorkspace } from '../src/index.mjs';
import { getAgentFieldRoles } from '../src/form-schema.mjs';

/** A video element stand-in: seeking fires `seeked` on a later task, like a browser; `picture(time)` is what it shows. */
function fakeVideo({ width = 1280, height = 720, duration = 6, picture = () => null, stall = false } = {}) {
  const video = new EventTarget();
  let current = 0;
  Object.assign(video, { videoWidth: width, videoHeight: height, duration, readyState: 4, seeking: false, muted: false, paused: true, seeks: [], plays: 0 });
  Object.defineProperty(video, 'currentTime', { get: () => current, set: value => {
    current = value; video.seeks.push(value); video.seeking = true;
    if (!stall) setTimeout(() => { video.seeking = false; video.dispatchEvent(new Event('seeked')); }, 0);
  } });
  video.picture = () => picture(current);
  video.play = async () => { video.plays++; video.paused = false; };
  video.pause = () => { video.paused = true; };
  return video;
}
/** A 2D context that records calls; drawing a fake video at thumbnail size remembers its picture for getImageData. */
function fakeContext(width, height) {
  const calls = [];
  let last = null;
  const ctx = { canvas: { width, height }, calls, fillStyle: '', strokeStyle: '', lineWidth: 1,
    drawImage(source, ...args) { calls.push(['drawImage', source, ...args]); last = source.picture?.() ?? null; },
    getImageData(x, y, w, h) { return { data: last?.data ?? new Uint8ClampedArray(w * h * 4) }; },
    fillRect(...args) { calls.push(['fillRect', ctx.fillStyle, ...args]); }, strokeRect(...args) { calls.push(['strokeRect', ctx.strokeStyle, ...args]); },
    save() { calls.push(['save']); }, restore() { calls.push(['restore']); } };
  return ctx;
}
const fakeCanvas = () => { const canvas = { width: 0, height: 0 }; canvas.getContext = () => (canvas.ctx ??= fakeContext(canvas.width, canvas.height)); return canvas; };

test('the Vertical Reframe template is a reviewed frame workspace that takes one video and no WebGL', () => {
  const tool = getAgentTemplate('vertical-reframe');
  assert.equal(AGENT_CATALOG.filter(agent => agent.workspace.kind === 'frame').length, 3);
  assert.deepEqual(tool.workspace, { kind: 'frame', operation: 'reframe' });
  assert.equal(tool.executionKind, 'browser-interactive'); assert.equal(tool.runtime, 'local'); assert.equal(tool.category, 'video');
  assert.deepEqual(validateAgentWorkspace(tool.workspace), []);
  assert.deepEqual(tool.fields.map(field => [field.id, field.options]), [['aspect', Object.keys(REFRAME_ASPECTS)], ['framing', Object.keys(REFRAME_FRAMING)]]);
  assert.deepEqual(getAgentFieldRoles(tool), { aspect: 'engine', framing: 'engine' });
  const policy = getAgentInputPolicy('vertical-reframe');
  assert.equal(policy.minFiles, 1); assert.equal(policy.maxFiles, 1); assert.doesNotMatch(policy.accept, /image/); assert.ok(!policy.needs.includes('webgl'));
  // The sculpture keeps its own policy (stills and WebGL).
  assert.ok(getAgentInputPolicy('frame-sculpture').needs.includes('webgl'));
});

test('recipe values map to plan settings, and every saved choice is valid', () => {
  assert.deepEqual(reframeRecipeSettings(), { aspect: '9:16', mode: 'follow' });
  assert.deepEqual(reframeRecipeSettings({ aspect: '4:5', framing: 'hold the centre' }), { aspect: '4:5', mode: 'hold' });
  assert.deepEqual(reframeRecipeSettings({ aspect: '21:9', framing: 'spin', mode: 'hold' }), { aspect: '9:16', mode: 'hold' });
  assert.deepEqual(reframeRecipeSettings({ aspect: '__proto__', framing: 'constructor' }), { aspect: '9:16', mode: 'follow' });
  for (const aspect of Object.keys(REFRAME_ASPECTS)) for (const framing of Object.keys(REFRAME_FRAMING)) {
    const settings = reframeRecipeSettings({ aspect, framing });
    assert.ok(planReframe([frame(null, 0)], settings).windows.length === 1);
  }
});

test('sample times sit mid-interval, cap long clips and refuse what cannot be planned', () => {
  assert.deepEqual(reframeSampleTimes(1, { fps: 4 }), [0.125, 0.375, 0.625, 0.875]);
  assert.equal(reframeSampleTimes(10).length, 50);
  const long = reframeSampleTimes(240);
  assert.equal(long.length, REFRAME_SAMPLING.maxFrames);
  assert.ok(long.every((time, i) => time < 240 && (!i || time > long[i - 1])));
  assert.deepEqual(reframeSampleTimes(0.01, { fps: 1 }), [0.005]);
  for (const bad of [0, -1, NaN, Infinity, REFRAME_SAMPLING.maxSeconds + 1]) assert.throws(() => reframeSampleTimes(bad), RangeError);
});

test('a real-size video is sampled by seeking, followed, and the plan uses the video size', async () => {
  // The subject crosses a 16:9 clip in six seconds; thumbnails are drawn from the time each seek landed on.
  const at = time => ({ x: 0.1 + 0.75 * time / 6 - 0.04, y: 0.35, width: 0.08, height: 0.3 });
  const video = fakeVideo({ picture: time => ({ data: scene(96, 54, at(time)) }) });
  const events = [];
  const plan = await planVideoReframe(video, { aspect: '9:16', canvas: fakeCanvas(), onProgress: event => events.push(event) });
  assert.deepEqual(plan.source, { width: 1280, height: 720 });
  assert.equal(plan.windows.length, 30);
  assert.deepEqual(video.seeks, reframeSampleTimes(6));
  const inside = plan.windows.filter(window => holds(window, at(window.time))).length / plan.windows.length;
  assert.ok(inside >= 0.95, `subject inside ${Math.round(inside * 100)}% of samples`);
  assert.equal(events.filter(event => event.stage === 'analyze').length, 30);
  assert.deepEqual(events.at(-2), { stage: 'analyze', frame: 30, frames: 30, progress: 1, message: 'Finding the subject' });
  assert.equal(events.at(-1).stage, 'plan');
  // Thumbnails keep the source aspect at 96 px on the long side.
  const frames = await sampleReframeFrames(fakeVideo({ duration: 1 }), { fps: 2, canvas: fakeCanvas() });
  assert.deepEqual(frames.map(f => [f.time, f.width, f.height, f.data.length]), [[0.25, 96, 54, 96 * 54 * 4], [0.75, 96, 54, 96 * 54 * 4]]);
});

test('sampling stops on abort, refuses a video without size and survives a throwing progress callback', async () => {
  const controller = new AbortController();
  const video = fakeVideo({ picture: () => ({ data: scene(96, 54, null) }) });
  const run = sampleReframeFrames(video, { canvas: fakeCanvas(), signal: controller.signal, onProgress: event => { if (event.frame === 3) controller.abort(); } });
  await assert.rejects(run, { name: 'AbortError' });
  assert.ok(video.seeks.length <= 4, 'no seeks after the abort');
  await assert.rejects(sampleReframeFrames(fakeVideo({ width: 0 }), { canvas: fakeCanvas() }), RangeError);
  const frames = await sampleReframeFrames(fakeVideo({ duration: 1 }), { fps: 2, canvas: fakeCanvas(), onProgress: () => { throw new Error('host bug'); } });
  assert.equal(frames.length, 2);
  await assert.rejects(sampleReframeFrames(fakeVideo({ duration: 1, stall: true }), { canvas: fakeCanvas(), timeoutMs: 5 }), { code: 'seek-timeout' });
  // A URL served without byte ranges reports seekable [0, 0]: refuse rather than plan on a frozen first frame.
  const unseekable = Object.assign(fakeVideo(), { seekable: { length: 1, start: () => 0, end: () => 0 } });
  await assert.rejects(sampleReframeFrames(unseekable, { canvas: fakeCanvas() }), /cannot jump/);
  assert.deepEqual(unseekable.seeks, []);
  assert.throws(() => createReframeRenderer({ plan: planReframe([frame(null, 0)], { sourceWidth: 1280, sourceHeight: 720 }), video: unseekable, context: fakeContext(10, 10) }), /cannot jump/);
  assert.doesNotThrow(() => createReframeRenderer({ plan: planReframe([frame(null, 0)], { sourceWidth: 1280, sourceHeight: 720 }), video: unseekable, context: fakeContext(10, 10), live: true }), 'live playback needs no seeking');
  const seekable = Object.assign(fakeVideo({ duration: 1 }), { seekable: { length: 1, start: () => 0, end: () => 1 } });
  assert.equal((await sampleReframeFrames(seekable, { fps: 2, canvas: fakeCanvas() })).length, 2);
});

test('the comparison shows the dimmed source with the crop outlined beside a result of the crop aspect', () => {
  const ctx = fakeContext(1280, 720), video = fakeVideo();
  const plan = planReframe([frame({ x: 0.7, y: 0.3, width: 0.1, height: 0.4 }, 0)], { sourceWidth: 1280, sourceHeight: 720 });
  const { source, crop, result } = drawReframeComparison(ctx, video, plan.windows[0]);
  assert.ok(Math.abs(source.width / source.height - 16 / 9) < 0.02);
  assert.ok(Math.abs(result.width / result.height - 9 / 16) < 0.02);
  assert.equal(crop.height, source.height); assert.ok(crop.x >= source.x && crop.x + crop.width <= source.x + source.width + 1);
  assert.ok(Math.abs(crop.x - (source.x + plan.windows[0].x * source.width)) <= 1);
  assert.ok(result.x >= source.x + source.width, 'result sits to the right of the source');
  assert.ok(source.x >= 0 && result.x + result.width <= 1280 && result.y >= 0 && result.y + result.height <= 720);
  const draws = ctx.calls.filter(call => call[0] === 'drawImage'), dims = ctx.calls.filter(call => call[0] === 'fillRect' && /rgba/.test(call[1]));
  assert.equal(draws.length, 2); assert.equal(dims.length, 4); assert.equal(ctx.calls.filter(call => call[0] === 'strokeRect').length, 1);
  // The result is drawn from the crop's own source pixels.
  assert.deepEqual(draws[1].slice(2, 10), [plan.windows[0].x * 1280, 0, plan.windows[0].width * 1280, 720, result.x, result.y, result.width, result.height]);
  // A narrow canvas still fits both panels.
  const narrow = drawReframeComparison(fakeContext(360, 640), video, plan.windows[0]);
  assert.ok(narrow.source.width > 0 && narrow.result.x + narrow.result.width <= 360);
  assert.throws(() => drawReframeComparison(fakeContext(0, 0), video, plan.windows[0]), TypeError);
  assert.throws(() => drawReframeComparison(ctx, video, { x: 0 }), TypeError);
});

test('the export renderer seeks to the middle of each frame, or plays muted in real time', async () => {
  const plan = planReframe([frame({ x: 0.1, y: 0.3, width: 0.1, height: 0.4 }, 0), frame({ x: 0.8, y: 0.3, width: 0.1, height: 0.4 }, 1, [20, 30, 200, 255])], { sourceWidth: 1280, sourceHeight: 720 });
  assert.deepEqual(plan.cuts, [1]);
  const ctx = fakeContext(608, 1080), video = fakeVideo({ duration: 2 });
  const renderer = createReframeRenderer({ plan, video, context: ctx, fps: 30 });
  await renderer.render(0, 0); await renderer.render(45, 1.5); await renderer.render(59, 59 / 30); await renderer.render(60, 2);
  assert.deepEqual(video.seeks.map(t => Math.round(t * 1e4) / 1e4), [0.0167, 1.5167, 1.9833, 1.999], 'never past the last decodable moment');
  const draws = ctx.calls.filter(call => call[0] === 'drawImage');
  assert.ok(Math.abs(draws[0][2] - reframeWindowAt(plan, 1 / 60).x * 1280) < 1e-6);
  assert.ok(Math.abs(draws[1][2] - plan.windows[1].x * 1280) < 1e-6, 'after the cut the new shot is framed');
  assert.notEqual(draws[0][2], draws[1][2]);
  assert.equal(video.plays, 0);
  const live = fakeVideo({ duration: 2 }), liveCtx = fakeContext(608, 1080);
  const player = createReframeRenderer({ plan, video: live, context: liveCtx, live: true });
  await player.render(0, 0); await player.render(1, 1 / 30);
  assert.equal(live.plays, 1); assert.equal(live.muted, true); assert.deepEqual(live.seeks, []);
  player.close(); assert.equal(live.paused, true);
  const stopped = new AbortController(); stopped.abort();
  await assert.rejects(createReframeRenderer({ plan, video, context: ctx, signal: stopped.signal }).render(0, 0), { name: 'AbortError' });
  assert.throws(() => createReframeRenderer({ plan, video: fakeVideo({ duration: NaN }), context: ctx }), RangeError);
});

test('export preparation says honestly whether the source sound comes along', async () => {
  const sound = { duration: 2, length: 96000, sampleRate: 48000 };
  const recorderWith = (types, extra = {}) => ({ MediaRecorder: { isTypeSupported: type => types.includes(type) }, ...extra });
  const types = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp9'];
  let ready = await prepareReframeExport({ width: 608, height: 1080, audio: sound, env: recorderWith(types, { AudioContext: function () {} }) });
  assert.equal(ready.carried, true); assert.equal(ready.audio, sound); assert.equal(ready.live, true); assert.equal(ready.probe.recorderType, types[0]);
  assert.match(ready.note, /original sound comes along/);
  ready = await prepareReframeExport({ width: 608, height: 1080, audio: sound, env: recorderWith(types) });
  assert.equal(ready.carried, false); assert.equal(ready.audio, undefined); assert.equal(ready.probe.recorderType, types[1]);
  assert.match(ready.note, /can’t add sound.*silent.*keeps its sound/);
  ready = await prepareReframeExport({ width: 608, height: 1080, audio: null, env: recorderWith(types, { AudioContext: function () {} }) });
  assert.equal(ready.carried, false); assert.match(ready.note, /no sound this browser can read/);
  ready = await prepareReframeExport({ width: 608, height: 1080, audio: sound, env: {} });
  assert.equal(ready.probe.engine, 'none'); assert.equal(ready.carried, false);
  // WebCodecs with an audio encoder carries the sound frame by frame (not live).
  const mb = { Output: class {}, BufferTarget: class {}, CanvasSource: class {}, Mp4OutputFormat: class {}, WebMOutputFormat: class {}, AudioBufferSource: class {}, canEncodeVideo: async () => true, canEncodeAudio: async () => true };
  ready = await prepareReframeExport({ width: 608, height: 1080, audio: sound, mediabunny: mb, env: { VideoEncoder: function () {}, VideoFrame: function () {}, AudioEncoder: function () {} } });
  assert.equal(ready.probe.engine, 'webcodecs'); assert.equal(ready.carried, true); assert.equal(ready.live, false); assert.equal(ready.probe.audioCodec, 'aac');
});

test('decodeMediaAudio returns the sound, or null for a silent or unreadable file; seekMedia waits for seeked', async () => {
  const file = (bytes = 8) => ({ size: bytes, arrayBuffer: async () => new ArrayBuffer(bytes) });
  const decoder = result => ({ OfflineAudioContext: class { decodeAudioData() { return result instanceof Error ? Promise.reject(result) : Promise.resolve(result); } } });
  const buffer = { duration: 3, length: 144000 };
  assert.equal(await decodeMediaAudio(file(), { env: decoder(buffer) }), buffer);
  assert.equal(await decodeMediaAudio(file(), { env: decoder(new DOMException('no audio', 'EncodingError')) }), null);
  assert.equal(await decodeMediaAudio(file(), { env: decoder({ duration: 0, length: 0 }) }), null);
  assert.equal(await decodeMediaAudio(file(), { env: {} }), null);
  await assert.rejects(decodeMediaAudio(file(100), { maxBytes: 10, env: decoder(buffer) }), { code: 'source-too-large' });
  const stopped = new AbortController(); stopped.abort();
  await assert.rejects(decodeMediaAudio(file(), { signal: stopped.signal, env: decoder(buffer) }), { name: 'AbortError' });
  const video = fakeVideo();
  await seekMedia(video, 2.5); assert.equal(video.currentTime, 2.5);
  await seekMedia(video, 2.5); assert.deepEqual(video.seeks, [2.5], 'already there: no second seek');
  await assert.rejects(seekMedia(video, -1), RangeError);
});

test('fast motion is not a cut: a cut must drop well below its neighbours (checked on real footage, 2026-12-14)', () => {
  // A very fast pan (every pair ~0.4 structure, like a drone shot at 5 samples a second), then a hard cut to another scene.
  const frames = Array.from({ length: 40 }, (_, i) => ({ ...texture(96, 54, i < 24 ? 3 : 4, (i < 24 ? i : i - 24) * 11), time: i / 5 }));
  const plan = planReframe(frames, { aspect: '9:16' });
  assert.deepEqual(plan.cuts, [24], 'only the real cut');
  assert.equal(plan.shots, 2);
  // The absolute thresholds alone would call most of the pan a string of cuts.
  assert.ok(planReframe(frames, { aspect: '9:16', cutContrast: 0 }).cuts.length > 10);
  // Explicit marks still win.
  assert.deepEqual(planReframe(frames.map((f, i) => i === 10 ? { ...f, cut: true } : i === 24 ? { ...f, cut: false } : f), { aspect: '9:16' }).cuts, [10]);
  assert.equal(REFRAME_DEFAULTS.cutContrast, 0.3);
});
