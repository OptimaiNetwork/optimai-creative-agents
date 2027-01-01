/**
 * Perfect Loop: find the stretch of a clip that repeats without a visible jump. Original, deterministic and
 * dependency-free; it scores on tiny luma thumbnails in Node or the browser and draws full frames in the browser.
 *
 * Every in/out pair `(i, j)` whose length fits `minSeconds`–`maxSeconds` is scored by how well playback can jump from
 * frame `j - 1` back to frame `i`. The *seam* term is an SSIM-lite structure score (Wang et al. 2004, on 4 × 4 luma
 * blocks) between frame `j`, which playback would have shown next, and frame `i`, which it shows instead. The *motion*
 * term asks the same of the neighbours (`i - 1` against `j - 1`, `i + 1` against `j + 1`), so a pendulum at the same
 * spot but swinging the other way does not pass for a loop. Among near-equal best pairs the shortest wins, so a
 * periodic clip gives its true period rather than a multiple of it. A seam below `cleanSeam` gets a crossfade whose
 * length grows with how far it falls short; a clean seam gets none.
 *
 * With a crossfade of `c` seconds the loop plays the source from `start + c` to `end`, blending its last `c` seconds
 * into `start … start + c`, so the final frame already shows the loop's first: `loopFrameAt` gives those source times
 * for any output time, `renderLoopFrame` draws them, and `drawLoopTimeline` marks the in/out points, the blend and
 * the seam on a strip. In the browser, `planVideoLoop` samples a `<video>` by seeking (via `reframe`'s sampler) and
 * `createLoopRenderer` feeds `exportCanvasVideo` frame by frame. Loops are silent: a cut through a soundtrack is
 * rarely seamless, so the export says so rather than carrying a sound that jumps.
 */
import { sampleReframeFrames } from './reframe.mjs';
import { seekMedia } from './video-export.mjs';

export const LOOP_DEFAULTS = Object.freeze({ minSeconds: 1, maxSeconds: 6, fps: 10, cleanSeam: 0.9, maxCrossfade: 0.6, minCrossfade: 0.15, crossfade: 'auto', motionWeight: 0.4, tieTolerance: 0.01 });
export const LOOP_LIMITS = Object.freeze({ maxFrames: 900, grid: 32, block: 4, maxSeconds: 60, maxCandidates: 5 });
export const LOOP_CROSSFADES = Object.freeze(['auto', 'always', 'never']);
/** Recipe choices for the Perfect Loop template: `length` picks the search window, `seam` the crossfade rule. */
export const LOOP_LENGTHS = Object.freeze({ short: Object.freeze([0.8, 3]), medium: Object.freeze([2, 6]), long: Object.freeze([4, 10]) });
export const LOOP_SEAMS = Object.freeze({ 'crossfade when needed': 'auto', 'always crossfade': 'always', 'hard cut': 'never' });
/** Sampling defaults for `planVideoLoop`: 10 thumbnails a second, 48 px on the long side, clips up to 60 seconds. */
export const LOOP_SAMPLING = Object.freeze({ fps: 10, maxSide: 48, maxFrames: 600, maxSeconds: 60 });

const num = (value, fallback, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
const round = (value, digits = 4) => Math.round(value * 10 ** digits) / 10 ** digits;
const clamp01 = value => Math.min(1, Math.max(0, value));
const isPixels = frame => frame && Number.isInteger(frame.width) && Number.isInteger(frame.height) && frame.width > 0 && frame.height > 0 && frame.data && frame.data.length === frame.width * frame.height * 4;
// SSIM constants for 8-bit luma: K1 = 0.01, K2 = 0.03, L = 255.
const C1 = (0.01 * 255) ** 2, C2 = (0.03 * 255) ** 2;

// Box-average a thumbnail's luma (BT.709) onto a grid whose long side is at most LOOP_LIMITS.grid, in whole blocks.
function lumaGrid(frame, w, h) {
  const { width, height, data } = frame, out = new Float32Array(w * h);
  for (let y = 0, o = 0; y < h; y++) {
    const y0 = Math.floor(y * height / h), y1 = Math.max(y0 + 1, Math.floor((y + 1) * height / h));
    for (let x = 0; x < w; x++, o++) {
      const x0 = Math.floor(x * width / w), x1 = Math.max(x0 + 1, Math.floor((x + 1) * width / w));
      let sum = 0;
      for (let sy = y0; sy < y1; sy++) for (let i = (sy * width + x0) * 4, end = (sy * width + x1) * 4; i < end; i += 4) sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      out[o] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
}
// Per-block mean and variance, so a pair only needs its covariance.
function blockStats(grid, w, h, b) {
  const bw = w / b, bh = h / b, mean = new Float32Array(bw * bh), variance = new Float32Array(bw * bh), n = b * b;
  for (let by = 0, k = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++, k++) {
    let s = 0, q = 0;
    for (let y = by * b; y < by * b + b; y++) for (let x = bx * b; x < bx * b + b; x++) { const v = grid[y * w + x]; s += v; q += v * v; }
    mean[k] = s / n; variance[k] = Math.max(0, q / n - (s / n) ** 2);
  }
  return { grid, mean, variance };
}
function ssim(a, b, w, block) {
  const n = block * block, bw = w / block, blocks = a.mean.length;
  let total = 0;
  for (let k = 0; k < blocks; k++) {
    const x0 = (k % bw) * block, y0 = Math.floor(k / bw) * block, ma = a.mean[k], mb = b.mean[k];
    let cross = 0;
    for (let y = y0; y < y0 + block; y++) for (let x = x0, i = y * w + x0; x < x0 + block; x++, i++) cross += a.grid[i] * b.grid[i];
    const covariance = cross / n - ma * mb;
    total += ((2 * ma * mb + C1) * (2 * covariance + C2)) / ((ma * ma + mb * mb + C1) * (a.variance[k] + b.variance[k] + C2));
  }
  return total / blocks;
}

/** How long a crossfade a seam of `score` needs (0 when it is clean), never more than a third of the loop. */
export function loopCrossfadeFor(score, period, { cleanSeam = LOOP_DEFAULTS.cleanSeam, maxCrossfade = LOOP_DEFAULTS.maxCrossfade, minCrossfade = LOOP_DEFAULTS.minCrossfade, crossfade = LOOP_DEFAULTS.crossfade } = {}) {
  if (crossfade === 'never' || !(period > 0)) return 0;
  const cap = Math.min(num(maxCrossfade, LOOP_DEFAULTS.maxCrossfade, 0, 5), period / 3), floor = Math.min(cap, num(minCrossfade, LOOP_DEFAULTS.minCrossfade, 0, 5));
  const short = clamp01((num(cleanSeam, LOOP_DEFAULTS.cleanSeam, 0, 1) - score) / 0.3);
  if (crossfade === 'always') return round(Math.max(cap * 0.5, floor + (cap - floor) * short), 3);
  return short > 0 ? round(floor + (cap - floor) * short, 3) : 0;
}

/**
 * Find the best loop in sampled frames: `{ time?, data, width, height }` RGBA thumbnails of one size, in order.
 * Options: `minSeconds`, `maxSeconds`, `fps` (for frames without `time`), `crossfade` ('auto' | 'always' | 'never'),
 * `cleanSeam`, `maxCrossfade`, `minCrossfade`. Returns a frozen loop: `start`, `end` and `period` (source seconds),
 * `crossfade` (seconds, 0 when the seam is clean), `duration` (output seconds, `period - crossfade`), `score`, `seam`
 * and `motion` (0–1), `startFrame`/`endFrame`, `wholeClip` (the score of simply repeating every sampled frame) and the
 * next best `candidates`.
 */
export function findLoop(frames, options = {}) {
  if (!Array.isArray(frames) || frames.length < 3) throw new TypeError('A loop needs at least three sampled frames.');
  if (frames.length > LOOP_LIMITS.maxFrames) throw new RangeError(`Perfect Loop scores at most ${LOOP_LIMITS.maxFrames} sampled frames; sample less often.`);
  if (!frames.every(isPixels)) throw new TypeError('Every frame needs RGBA data, width and height.');
  const { width, height } = frames[0];
  if (!frames.every(frame => frame.width === width && frame.height === height)) throw new RangeError('Every sampled frame must be the same size.');
  const crossfade = options.crossfade ?? LOOP_DEFAULTS.crossfade;
  if (!LOOP_CROSSFADES.includes(crossfade)) throw new RangeError('Loop crossfade must be auto, always or never.');
  const fps = num(options.fps, LOOP_DEFAULTS.fps, 0.1, 240), weight = num(options.motionWeight, LOOP_DEFAULTS.motionWeight, 0, 1);
  const minSeconds = num(options.minSeconds, LOOP_DEFAULTS.minSeconds, 0.05, LOOP_LIMITS.maxSeconds), maxSeconds = Math.max(minSeconds, num(options.maxSeconds, LOOP_DEFAULTS.maxSeconds, 0.05, LOOP_LIMITS.maxSeconds));
  const times = [];
  for (let index = 0, last = -Infinity; index < frames.length; index++) {
    let time = Number.isFinite(frames[index].time) ? frames[index].time : index / fps;
    if (!(time > last)) time = last + 1e-3;
    times.push(time); last = time;
  }
  const step = (times.at(-1) - times[0]) / (times.length - 1);
  const span = times.at(-1) - times[0];
  if (span + 1e-9 < minSeconds) throw new RangeError(`The clip is shorter than the shortest loop (${minSeconds} s); choose a shorter loop or a longer clip.`);

  const block = LOOP_LIMITS.block, scale = LOOP_LIMITS.grid / Math.max(width, height);
  const w = Math.max(block, Math.round(width * scale / block) * block), h = Math.max(block, Math.round(height * scale / block) * block);
  const stats = frames.map(frame => blockStats(lumaGrid(frame, w, h), w, h, block));
  const pairs = new Map(), pair = (i, j) => { const key = i * frames.length + j; let value = pairs.get(key); if (value === undefined) { value = ssim(stats[i], stats[j], w, block); pairs.set(key, value); } return value; };
  const scored = [];
  for (let i = 0; i < frames.length - 1; i++) for (let j = i + 1; j < frames.length; j++) {
    const period = times[j] - times[i];
    if (period > maxSeconds + 1e-9) break;
    if (period < minSeconds - 1e-9) continue;
    const seam = pair(i, j), around = [];
    if (i > 0) around.push(pair(i - 1, j - 1));
    if (j + 1 < frames.length) around.push(pair(i + 1, j + 1));
    const motion = around.length ? around.reduce((a, b) => a + b, 0) / around.length : seam;
    scored.push({ i, j, period, seam, motion, score: (1 - weight) * seam + weight * motion });
  }
  if (!scored.length) throw new RangeError('No loop length fits the clip; widen minSeconds–maxSeconds.');
  const best = Math.max(...scored.map(row => row.score));
  // Near-equal scores are the same loop played twice (or once more from a later frame): take the shortest, then the earliest.
  const pick = scored.filter(row => row.score >= best - LOOP_DEFAULTS.tieTolerance).sort((a, b) => a.period - b.period || round(b.score, 3) - round(a.score, 3) || a.i - b.i)[0];
  const fade = loopCrossfadeFor(pick.score, pick.period, { ...options, crossfade });
  const describe = row => Object.freeze({ start: round(times[row.i]), end: round(times[row.j]), period: round(row.period), score: round(row.score), seam: round(row.seam), motion: round(row.motion) });
  const others = [];
  for (const row of [...scored].sort((a, b) => b.score - a.score)) {
    if (others.length >= LOOP_LIMITS.maxCandidates) break;
    if (row === pick || [pick, ...others].some(other => Math.abs(times[other.i] - times[row.i]) < step * 3 && Math.abs(other.period - row.period) < step * 3)) continue;
    others.push(row);
  }
  const whole = pair(0, frames.length - 1);
  return Object.freeze({
    start: round(times[pick.i]), end: round(times[pick.j]), period: round(pick.period), crossfade: fade, duration: round(pick.period - fade),
    needsCrossfade: fade > 0, score: round(pick.score), seam: round(pick.seam), motion: round(pick.motion), startFrame: pick.i, endFrame: pick.j,
    wholeClip: round(whole), step: round(step), candidates: Object.freeze(others.map(describe)),
  });
}

const checkLoop = loop => { if (!loop || ![loop.start, loop.end, loop.crossfade, loop.duration].every(Number.isFinite) || !(loop.duration > 0)) throw new TypeError('Use a loop from findLoop.'); };
/**
 * Source times for output `time` (seconds, wrapped into the loop): `a` always, and with a crossfade `b` and its
 * `mix` (0–1) to draw over `a`. `toSeam` is the seconds left before the loop starts again.
 */
export function loopFrameAt(loop, time) {
  checkLoop(loop);
  const t = ((Number.isFinite(time) ? time : 0) % loop.duration + loop.duration) % loop.duration;
  const a = loop.start + loop.crossfade + t, from = loop.end - loop.crossfade;
  const mix = loop.crossfade > 0 && a > from ? clamp01((a - from) / loop.crossfade) : 0;
  return Object.freeze({ time: round(t, 6), a: round(a, 6), b: mix > 0 ? round(loop.start + (a - from), 6) : null, mix: round(mix, 6), toSeam: round(loop.duration - t, 6) });
}

const sizeOf = source => [source?.videoWidth ?? source?.naturalWidth ?? source?.displayWidth ?? source?.width, source?.videoHeight ?? source?.naturalHeight ?? source?.displayHeight ?? source?.height];
// Cover (fill and crop) or contain (fit whole) one source into a destination box.
function drawFit(ctx, source, dx, dy, dw, dh, fit, size) {
  const [width, height] = size ?? sizeOf(source);
  if (!(width > 0) || !(height > 0)) throw new RangeError('The source has no size yet; wait for its first frame.');
  const scale = fit === 'contain' ? Math.min(dw / width, dh / height) : Math.max(dw / width, dh / height);
  const w = width * scale, h = height * scale;
  if (fit === 'contain') ctx.drawImage(source, 0, 0, width, height, dx + (dw - w) / 2, dy + (dh - h) / 2, w, h);
  else { const sw = dw / scale, sh = dh / scale; ctx.drawImage(source, (width - sw) / 2, (height - sh) / 2, sw, sh, dx, dy, dw, dh); }
}

/**
 * Draw one loop frame onto `ctx`'s canvas (or `{ dx, dy, dWidth, dHeight }`): `a` (a video, bitmap, image or canvas
 * already showing the source at `loopFrameAt(...).a`), then `b` over it at `mix` when the loop is crossfading.
 * `fit` is 'cover' (default) or 'contain'.
 */
export function renderLoopFrame(ctx, { a, b = null, mix = 0 } = {}, { fit = 'cover', dx = 0, dy = 0, dWidth, dHeight, sourceWidth, sourceHeight } = {}) {
  if (!ctx || typeof ctx.drawImage !== 'function') throw new TypeError('renderLoopFrame needs a 2D canvas context.');
  if (!a) throw new TypeError('renderLoopFrame needs the frame to draw (a).');
  const W = dWidth ?? ctx.canvas?.width, H = dHeight ?? ctx.canvas?.height;
  if (!(W > 0) || !(H > 0)) throw new RangeError('Give dWidth and dHeight, or a context with a sized canvas.');
  const size = sourceWidth > 0 && sourceHeight > 0 ? [sourceWidth, sourceHeight] : undefined;
  drawFit(ctx, a, dx, dy, W, H, fit, size);
  const amount = clamp01(Number(mix) || 0);
  if (b && amount > 0) {
    const previous = ctx.globalAlpha ?? 1;
    ctx.globalAlpha = previous * amount;
    drawFit(ctx, b, dx, dy, W, H, fit, sizeOf(b)[0] > 0 ? undefined : size);
    ctx.globalAlpha = previous;
  }
  return Object.freeze({ mix: amount });
}

/**
 * A strip for the whole clip (`sourceDuration` seconds) inside `{ x, y, width, height }` on `ctx`: the loop's in/out
 * span, the crossfade zones at both ends, the seam line at `end` and a playhead at output `time`. Returns the
 * rectangles and the playhead's x in canvas pixels.
 */
export function drawLoopTimeline(ctx, loop, { x = 0, y = 0, width, height, time = 0, sourceDuration, track = 'rgba(255, 255, 255, 0.14)', span = '#f4d58d', blend = '#b98a3e', seam = '#ff8a7a', head = '#ffffff' } = {}) {
  checkLoop(loop);
  if (!ctx || typeof ctx.fillRect !== 'function') throw new TypeError('drawLoopTimeline needs a 2D canvas context.');
  const W = width ?? ctx.canvas?.width, H = height ?? 12, total = sourceDuration > 0 ? sourceDuration : loop.end;
  if (!(W > 0) || !(H > 0) || !(total >= loop.end - 1e-6)) throw new RangeError('Give a width, a height and the clip duration (at least the loop end).');
  const at = seconds => x + clamp01(seconds / total) * W, box = (from, to, inset = 0) => Object.freeze({ x: at(from), y: y + inset, width: Math.max(1, at(to) - at(from)), height: H - inset * 2 });
  const spanRect = box(loop.start, loop.end), fadeIn = loop.crossfade > 0 ? box(loop.start, loop.start + loop.crossfade) : null, fadeOut = loop.crossfade > 0 ? box(loop.end - loop.crossfade, loop.end) : null;
  ctx.save?.();
  ctx.fillStyle = track; ctx.fillRect(x, y, W, H);
  ctx.fillStyle = span; ctx.fillRect(spanRect.x, spanRect.y, spanRect.width, spanRect.height);
  if (fadeIn) { ctx.fillStyle = blend; ctx.fillRect(fadeIn.x, fadeIn.y, fadeIn.width, fadeIn.height); ctx.fillRect(fadeOut.x, fadeOut.y, fadeOut.width, fadeOut.height); }
  const seamX = at(loop.end), frame = loopFrameAt(loop, time), headX = at(frame.a);
  ctx.fillStyle = seam; ctx.fillRect(Math.round(seamX - 1.5), y - 3, 3, H + 6);
  ctx.fillStyle = head; ctx.fillRect(Math.round(headX - 1), y - 2, 2, H + 4);
  ctx.restore?.();
  return Object.freeze({ span: spanRect, fadeIn, fadeOut, seamX: round(seamX, 2), headX: round(headX, 2) });
}

/** findLoop options from saved recipe values (`length`, `seam`); unknown or missing values fall back to the defaults. */
export function loopRecipeSettings(values = {}) {
  const [minSeconds, maxSeconds] = Object.hasOwn(LOOP_LENGTHS, values?.length) ? LOOP_LENGTHS[values.length] : LOOP_LENGTHS.medium;
  const crossfade = Object.hasOwn(LOOP_SEAMS, values?.seam) ? LOOP_SEAMS[values.seam] : LOOP_CROSSFADES.includes(values?.crossfade) ? values.crossfade : LOOP_DEFAULTS.crossfade;
  return Object.freeze({ minSeconds, maxSeconds, crossfade });
}

const checkSummary = loop => { checkLoop(loop); if (!Number.isFinite(loop.score)) throw new TypeError('Use a loop from findLoop, or its loopRunOutput.'); };
/**
 * What a run record keeps about a loop, for `createRunRecord({ output })`: flat numbers, never part of the run's hash,
 * and enough for `describeLoop` to say the same words about a stored run as about the loop itself.
 */
export function loopRunOutput(loop) {
  checkSummary(loop);
  const { start, end, duration, crossfade, score } = loop;
  return Object.freeze({ kind: 'loop', start, end, duration, crossfade, score });
}

/** One sentence about a loop (or a stored `loopRunOutput`) for the host's status line; `short` gives a label for a thumbnail. */
export function describeLoop(loop, { short = false } = {}) {
  checkSummary(loop);
  const percent = value => `${Math.round(clamp01(value) * 100)}%`, seconds = value => `${round(value, 1)} s`;
  if (short) return `${percent(loop.score)} · ${loop.crossfade ? `${seconds(loop.crossfade)} crossfade` : 'clean cut'}`;
  const where = `${seconds(loop.duration)} loop from ${seconds(loop.start)} to ${seconds(loop.end)}`;
  if (!loop.crossfade) return `A ${where}: the seam matches ${percent(loop.score)}, so it repeats with a clean cut.`;
  return `A ${where}: the seam matches ${percent(loop.score)}, so a ${seconds(loop.crossfade)} crossfade hides the jump.`;
}

const canceled = () => new DOMException('Loop search canceled.', 'AbortError');

/** Sample a loaded `<video>` (10 thumbnails a second, 48 px) and find its loop in one call. Clips up to 60 seconds. */
export async function planVideoLoop(video, options = {}) {
  const { fps = LOOP_SAMPLING.fps, maxFrames = LOOP_SAMPLING.maxFrames, maxSide = LOOP_SAMPLING.maxSide, signal, onProgress, canvas, timeoutMs, ...loop } = options;
  if (!(video?.duration > 0)) throw new RangeError('The video has no duration yet; wait for its metadata.');
  if (video.duration > LOOP_SAMPLING.maxSeconds) throw new RangeError(`Perfect Loop works on clips up to ${LOOP_SAMPLING.maxSeconds} seconds.`);
  const frames = await sampleReframeFrames(video, { fps, maxFrames, maxSide, signal, onProgress, canvas, timeoutMs, message: 'Looking for the loop' });
  if (signal?.aborted) throw canceled();
  try { onProgress?.({ stage: 'plan', message: 'Scoring every seam' }); } catch { /* A host callback never breaks a run. */ }
  return findLoop(frames, loop);
}

/**
 * A `render(frame, seconds)` for `exportCanvasVideo` that draws the loop from `video` onto `context`'s canvas, seeking
 * to each frame's source time. A crossfading frame seeks twice and blends through `scratch` (made when omitted).
 * `repeats` plays the loop that many times in one file. `frames` is the count to pass to the exporter.
 */
export function createLoopRenderer({ loop, video, context, fps = 30, repeats = 1, fit = 'cover', scratch, signal, timeoutMs } = {}) {
  checkLoop(loop);
  if (!context || typeof context.drawImage !== 'function' || !(context.canvas?.width > 0)) throw new TypeError('createLoopRenderer needs a 2D context with a sized canvas.');
  if (!(video?.duration > 0)) throw new RangeError('The video has no duration yet; wait for its metadata.');
  const rate = num(fps, 30, 1, 120), times = Math.round(num(repeats, 1, 1, 20)), end = Math.max(0, video.duration - 1e-3);
  const W = context.canvas.width, H = context.canvas.height;
  let surface = scratch ?? null, blendContext = null;
  const ensure = () => {
    if (blendContext) return blendContext;
    surface ??= typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(W, H) : globalThis.document?.createElement('canvas');
    if (!surface) throw new TypeError('Pass a scratch canvas: this environment has none.');
    surface.width = W; surface.height = H;
    return (blendContext = surface.getContext('2d'));
  };
  return Object.freeze({
    frames: Math.max(1, Math.round(loop.duration * times * rate)),
    async render(frame, seconds) {
      if (signal?.aborted) throw canceled();
      const at = loopFrameAt(loop, (Number.isFinite(seconds) ? seconds : frame / rate) + 0.5 / rate);
      if (at.b !== null) {
        const blendWith = ensure();
        await seekMedia(video, Math.min(end, at.b), { signal, timeoutMs });
        drawFit(blendWith, video, 0, 0, W, H, fit);
      }
      await seekMedia(video, Math.min(end, at.a), { signal, timeoutMs });
      renderLoopFrame(context, { a: video, b: at.b !== null ? surface : null, mix: at.mix }, { fit });
    },
    close() { surface = null; blendContext = null; },
  });
}
