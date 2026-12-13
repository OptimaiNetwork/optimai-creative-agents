/**
 * Reframe a landscape video for vertical, portrait or square feeds. Original,
 * deterministic and dependency-free; it plans on small thumbnails in Node or
 * the browser and draws full frames with one nine-argument `drawImage`.
 *
 * A cover crop at full height (or full width) can slide along one axis only, so
 * the plan is a "virtual camera" on that axis. Each sampled frame names a
 * target: an explicit `subject` point, else the area-weighted centre of `faces`,
 * else the smart-crop focus window (`findFocusCrop` on the focus map). The
 * camera holds while the target stays inside a dead zone around it, follows it
 * through a One-Euro filter (Casiez, Roussel and Vogel, CHI 2012) when it leaves,
 * and never moves faster than `maxSpeed` crops a second. At a hard cut, found
 * with `compareOutputs` (or marked with `cut: true`), the filter resets and the
 * camera jumps to the new shot's target on that very frame.
 */
import { computeFocusMap, findFocusCrop } from './smart-crop.mjs';
import { compareOutputs } from './compare.mjs';
import { createOneEuroFilter } from './landmark-filter.mjs';

export const REFRAME_ASPECTS = Object.freeze({ '9:16': 9 / 16, '4:5': 4 / 5, '1:1': 1 });
export const REFRAME_DEFAULTS = Object.freeze({ aspect: '9:16', mode: 'follow', deadZone: 0.1, maxSpeed: 1.5, minCutoff: 0.6, beta: 12, cutSimilarity: 0.5, cutChange: 0.25, fps: 10 });
export const REFRAME_LIMITS = Object.freeze({ maxFrames: 18_000, maxDeadZone: 0.45, maxSpeed: 20, compareSide: 64, maxOutputSide: 4096 });
export const REFRAME_MODES = Object.freeze(['follow', 'hold']);

const num = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const round = value => Math.round(value * 1e5) / 1e5;
const clamp01 = value => Math.min(1, Math.max(0, value));

/** A crop aspect (width / height) from a preset name, an "a:b" string or a positive number. */
export function resolveReframeAspect(aspect = REFRAME_DEFAULTS.aspect) {
  if (Number.isFinite(aspect) && aspect > 0) return aspect;
  if (typeof aspect === 'string' && REFRAME_ASPECTS[aspect]) return REFRAME_ASPECTS[aspect];
  const match = typeof aspect === 'string' ? /^\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)\s*$/.exec(aspect) : null;
  if (match && Number(match[1]) > 0 && Number(match[2]) > 0) return Number(match[1]) / Number(match[2]);
  throw new RangeError('Reframe aspect must be 9:16, 4:5, 1:1, another "w:h" or a positive number.');
}

// The crop as fractions of the source, and which axis it can slide along ('x', 'y' or null when it fills the frame).
function cropShape(sourceAspect, aspect) {
  if (aspect < sourceAspect - 1e-9) return { axis: 'x', size: aspect / sourceAspect, width: aspect / sourceAspect, height: 1 };
  if (aspect > sourceAspect + 1e-9) return { axis: 'y', size: sourceAspect / aspect, width: 1, height: sourceAspect / aspect };
  return { axis: null, size: 1, width: 1, height: 1 };
}

const isPixels = frame => frame && Number.isInteger(frame.width) && Number.isInteger(frame.height) && frame.data && frame.data.length === frame.width * frame.height * 4;

// Where this frame wants the crop's centre on the sliding axis (0–1), or null when it says nothing.
function frameTarget(frame, axis, shape) {
  const k = axis === 'x' ? 'x' : 'y';
  if (frame.subject && Number.isFinite(frame.subject[k])) return clamp01(frame.subject[k]);
  if (Array.isArray(frame.faces) && frame.faces.length) {
    let sum = 0, weight = 0;
    for (const box of frame.faces) {
      if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) continue;
      const area = box.width * box.height;
      sum += (k === 'x' ? box.x + box.width / 2 : box.y + box.height / 2) * area; weight += area;
    }
    if (weight > 0) return clamp01(sum / weight);
  }
  const focus = frame.focus ?? (isPixels(frame) ? { map: computeFocusMap(frame.data, frame.width, frame.height), width: frame.width, height: frame.height } : null);
  if (!focus?.map) return null;
  const mapAspect = focus.width / focus.height;
  // A thumbnail's rounded size can differ a hair from the source's aspect; ask for the crop that has the same share.
  if (!focus.map.some(value => value > 0)) return null;
  const crop = findFocusCrop(focus.map, focus.width, focus.height, axis === 'x' ? mapAspect * shape.size : mapAspect / shape.size);
  return k === 'x' ? crop.x + crop.width / 2 : crop.y + crop.height / 2;
}

function isCut(previous, frame, options) {
  if (frame.cut === true) return true;
  if (frame.cut === false || !isPixels(previous) || !isPixels(frame)) return false;
  const result = compareOutputs(previous, frame, { maxSide: REFRAME_LIMITS.compareSide });
  return result.changed >= options.cutChange && result.overall.ssim < options.cutSimilarity;
}

/**
 * Plan a moving crop of `aspect` over sampled frames. Each frame is `{ time? (seconds), data/width/height (an RGBA
 * thumbnail), focus?, faces?, subject?, cut? }`. Returns a frozen plan: `windows` (one `{ time, x, y, width, height,
 * target, cut, shot }` per frame, all fractions of the source), `cuts` (frame indexes that start a shot), `axis`, `aspect`.
 */
export function planReframe(frames, options = {}) {
  if (!Array.isArray(frames) || frames.length < 1) throw new TypeError('Reframe needs at least one sampled frame.');
  if (frames.length > REFRAME_LIMITS.maxFrames) throw new RangeError(`Reframe plans at most ${REFRAME_LIMITS.maxFrames} sampled frames; sample less often.`);
  const aspect = resolveReframeAspect(options.aspect ?? REFRAME_DEFAULTS.aspect);
  const mode = options.mode ?? REFRAME_DEFAULTS.mode;
  if (!REFRAME_MODES.includes(mode)) throw new RangeError('Reframe mode must be follow or hold.');
  const first = frames.find(isPixels) ?? frames.find(frame => frame?.focus);
  const sourceWidth = options.sourceWidth ?? first?.width ?? first?.focus?.width, sourceHeight = options.sourceHeight ?? first?.height ?? first?.focus?.height;
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) throw new RangeError('Give sourceWidth and sourceHeight, or frames with pixels.');
  const settings = {
    deadZone: num(options.deadZone, REFRAME_DEFAULTS.deadZone, 0, REFRAME_LIMITS.maxDeadZone),
    maxSpeed: num(options.maxSpeed, REFRAME_DEFAULTS.maxSpeed, 0.01, REFRAME_LIMITS.maxSpeed),
    cutSimilarity: num(options.cutSimilarity, REFRAME_DEFAULTS.cutSimilarity, 0, 1),
    cutChange: num(options.cutChange, REFRAME_DEFAULTS.cutChange, 0, 1),
    fps: num(options.fps, REFRAME_DEFAULTS.fps, 0.1, 240),
  };
  const shape = cropShape(sourceWidth / sourceHeight, aspect), half = shape.size / 2;
  const fit = value => Math.min(1 - half, Math.max(half, value));
  const euro = createOneEuroFilter({ minCutoff: num(options.minCutoff, REFRAME_DEFAULTS.minCutoff, 0.01, 100), beta: num(options.beta, REFRAME_DEFAULTS.beta, 0, 1000), dCutoff: 1 });

  // Pass 1: times, raw targets (held over frames that say nothing) and shot boundaries.
  const rows = [];
  let lastTime = -Infinity, lastTarget = 0.5, shot = -1;
  for (let index = 0; index < frames.length; index++) {
    const frame = frames[index] ?? {};
    let time = Number.isFinite(frame.time) ? frame.time : index / settings.fps;
    if (!(time > lastTime)) time = lastTime + 1e-3; // Repeated or reordered times would stall the filter.
    const cut = index === 0 || isCut(frames[index - 1], frame, settings);
    if (cut) { shot++; lastTarget = 0.5; }
    const found = shape.axis ? frameTarget(frame, shape.axis, shape) : null;
    if (found !== null) lastTarget = found;
    rows.push({ time, cut, shot, known: found !== null, target: fit(found ?? lastTarget) });
    lastTime = time;
  }
  // A shot whose first frames say nothing starts where its first known target is, not in the middle.
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    while (end < rows.length && !rows[end].cut) end++;
    const known = rows.slice(start, end).findIndex(row => row.known);
    for (let index = start; known > 0 && index < start + known; index++) rows[index].target = rows[start + known].target;
    start = end;
  }

  // Pass 2: the camera. Hold mode keeps each shot's median target; follow mode runs dead zone → One-Euro → speed cap.
  const held = new Map();
  if (mode === 'hold') for (let s = 0; s <= shot; s++) { const t = rows.filter(row => row.shot === s).map(row => row.target).sort((a, b) => a - b); held.set(s, t.length % 2 ? t[t.length >> 1] : (t[t.length / 2 - 1] + t[t.length / 2]) / 2); }
  let camera = 0.5, previousTime = 0;
  const windows = rows.map((row, index) => {
    if (!shape.axis) camera = 0.5;
    else if (mode === 'hold') camera = fit(held.get(row.shot));
    else if (row.cut) { euro.reset(); camera = row.target; euro.filter(camera, row.time * 1000); }
    else {
      const zone = settings.deadZone * shape.size, gap = row.target - camera;
      const goal = gap > zone ? row.target - zone : gap < -zone ? row.target + zone : camera;
      const smooth = euro.filter(goal, row.time * 1000), limit = settings.maxSpeed * shape.size * (row.time - previousTime);
      camera = fit(camera + Math.max(-limit, Math.min(limit, smooth - camera)));
    }
    previousTime = row.time;
    const start = camera - half;
    return Object.freeze({
      time: round(row.time), x: shape.axis === 'x' ? round(start) : 0, y: shape.axis === 'y' ? round(start) : 0,
      width: round(shape.width), height: round(shape.height), target: round(row.target), cut: row.cut && index > 0, shot: row.shot,
    });
  });
  let moving = 0;
  for (let index = 1; index < windows.length; index++) if (!windows[index].cut && (windows[index].x !== windows[index - 1].x || windows[index].y !== windows[index - 1].y)) moving++;
  return Object.freeze({
    aspect, mode, axis: shape.axis, source: Object.freeze({ width: sourceWidth, height: sourceHeight }),
    windows: Object.freeze(windows), cuts: Object.freeze(windows.flatMap((w, i) => w.cut ? [i] : [])), shots: shot + 1,
    moving: windows.length > 1 ? round(moving / (windows.length - 1)) : 0,
  });
}
/**
 * The crop window at any playback `time` (seconds): linear between the two samples around it, never blended across a
 * cut (a new shot's window applies from its first sample). Before the first sample or after the last it holds the end.
 */
export function reframeWindowAt(plan, time) {
  const windows = plan?.windows;
  if (!windows?.length) throw new TypeError('Use a plan from planReframe.');
  if (!(time > windows[0].time)) return windows[0];
  let lo = 0, hi = windows.length - 1;
  if (time >= windows[hi].time) return windows[hi];
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (windows[mid].time <= time) lo = mid; else hi = mid; }
  const a = windows[lo], b = windows[hi];
  if (b.cut) return a;
  const t = (time - a.time) / (b.time - a.time);
  return Object.freeze({ ...a, time, x: round(a.x + (b.x - a.x) * t), y: round(a.y + (b.y - a.y) * t), target: round(a.target + (b.target - a.target) * t) });
}

/**
 * Output pixels for a reframed export: the crop's size in source pixels, scaled down so the long side is at most
 * `maxSide` (never up), with even width and height for video encoders.
 */
export function reframeOutputSize(sourceWidth, sourceHeight, aspect = REFRAME_DEFAULTS.aspect, { maxSide = 1920 } = {}) {
  if (!(sourceWidth > 0) || !(sourceHeight > 0)) throw new RangeError('Source dimensions must be positive numbers.');
  const ratio = resolveReframeAspect(aspect), shape = cropShape(sourceWidth / sourceHeight, ratio);
  const cropWidth = sourceWidth * shape.width, cropHeight = sourceHeight * shape.height;
  const scale = Math.min(1, num(maxSide, 1920, 16, REFRAME_LIMITS.maxOutputSide) / Math.max(cropWidth, cropHeight));
  const even = value => Math.max(2, Math.round(value / 2) * 2);
  const height = even(cropHeight * scale);
  return Object.freeze({ width: even(height * ratio), height, crop: Object.freeze({ width: round(cropWidth), height: round(cropHeight) }) });
}

/**
 * Draw `source` (a video, bitmap, image or canvas) through `window` onto the whole of `ctx`'s canvas, or into
 * `{ dx, dy, dWidth, dHeight }`. Source size comes from `videoWidth`/`width` unless given. Returns the source rectangle.
 */
export function drawReframedFrame(ctx, source, window, options = {}) {
  if (!ctx || typeof ctx.drawImage !== 'function') throw new TypeError('drawReframedFrame needs a 2D canvas context.');
  if (!window || ![window.x, window.y, window.width, window.height].every(Number.isFinite) || window.width <= 0 || window.height <= 0) throw new TypeError('Use a window from planReframe or reframeWindowAt.');
  const width = options.sourceWidth ?? source?.videoWidth ?? source?.naturalWidth ?? source?.displayWidth ?? source?.width;
  const height = options.sourceHeight ?? source?.videoHeight ?? source?.naturalHeight ?? source?.displayHeight ?? source?.height;
  if (!(width > 0) || !(height > 0)) throw new RangeError('The source has no size yet; wait for its first frame.');
  const sw = Math.min(width, window.width * width), sh = Math.min(height, window.height * height);
  const sx = Math.min(width - sw, Math.max(0, window.x * width)), sy = Math.min(height - sh, Math.max(0, window.y * height));
  const dx = options.dx ?? 0, dy = options.dy ?? 0, dWidth = options.dWidth ?? ctx.canvas?.width, dHeight = options.dHeight ?? ctx.canvas?.height;
  if (!(dWidth > 0) || !(dHeight > 0)) throw new RangeError('Give dWidth and dHeight, or a context with a sized canvas.');
  ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dWidth, dHeight);
  return Object.freeze({ x: sx, y: sy, width: sw, height: sh });
}
