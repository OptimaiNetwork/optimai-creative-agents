import assert from 'node:assert/strict';
import test from 'node:test';
import { REFRAME_ASPECTS, REFRAME_LIMITS, drawReframedFrame, planReframe, reframeOutputSize, reframeWindowAt, resolveReframeAspect } from '../src/reframe.mjs';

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
