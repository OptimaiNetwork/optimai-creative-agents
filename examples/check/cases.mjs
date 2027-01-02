// Browser check: what to run, what is right, and the report. No DOM here: the page passes the canvas, the graphics card, the muxer and
// a video reader in `env`, so the same list runs in Node tests. Every picture is drawn by the SDK; nothing is uploaded.
import { createBenchmarkImage } from '../../src/benchmark.mjs';
import { CAMERA_LOOK_EFFECTS, applyCameraLook, cameraLookLut } from '../../src/camera-renderer.mjs';
import { GRADE_PRESETS, gradePixels } from '../../src/color-grade.mjs';
import { GLITCH_EFFECTS, glitchPixels } from '../../src/glitch.mjs';
import { GPU_PRINT_LOOKS } from '../../src/gpu-pixels.mjs';
import { FILM_LOOKS, applyLut, filmLut } from '../../src/lut.mjs';
import { PRINT_LOOKS, printPixels } from '../../src/print.mjs';
import { TRANSITION_STYLES, composeTransition } from '../../src/transition.mjs';
import { VIDEO_EXPORT_FORMATS, chooseRecorderType, createLiveFinisher, exportCanvasVideo, probeVideoExport, recordCanvasVideo } from '../../src/video-export.mjs';
import { EXPECTED_LOOKS } from './expected.mjs';

export const CHECK_PICTURE = Object.freeze({ width: 96, height: 64 });
export const CHECK_CLIP = Object.freeze({ width: 320, height: 192, fps: 30, seconds: 2, tone: 440 });
const GRID = [8, 4], { width: W, height: H } = CHECK_PICTURE;
const picture = shift => createBenchmarkImage(W, H, shift);
const copy = pixels => new Uint8ClampedArray(pixels);

/** Thrown by a case this browser cannot run; reported as `skip`, with the reason. */
export class CheckSkip extends Error { constructor(reason) { super(reason); this.name = 'CheckSkip'; } }
const skip = reason => { throw new CheckSkip(reason); };
const wrong = message => { throw new Error(message); };

/** A short description of a picture: an exact FNV-1a hash, and the mean color of an 8×4 grid as hex for a near match. */
export function describePixels(pixels, width = W, height = H) {
  let hash = 0x811c9dc5;
  for (const value of pixels) hash = Math.imul(hash ^ value, 0x01000193) >>> 0;
  const [columns, rows] = GRID, sums = new Float64Array(columns * rows * 3), counts = new Uint32Array(columns * rows);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    const cell = Math.floor(y * rows / height) * columns + Math.floor(x * columns / width);
    counts[cell]++; for (let c = 0; c < 3; c++) sums[cell * 3 + c] += pixels[i + c];
  }
  return { hash: hash.toString(16).padStart(8, '0'), grid: Array.from(sums, (sum, i) => Math.round(sum / counts[Math.floor(i / 3)]).toString(16).padStart(2, '0')).join('') };
}
/** The largest difference between two grids, in levels of 255. */
export function gridDistance(a, b) {
  if (a.length !== b.length) return 255;
  let most = 0;
  for (let i = 0; i < a.length; i += 2) most = Math.max(most, Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));
  return most;
}

// Math functions may differ in the last bit between browsers. In a print that can flip a few dots, hence the wider tolerance.
const look = (id, title, run, tolerance = 1) => ({ id, title, tolerance, run });
/** Every look on the built-in pictures, on the CPU: `run()` returns RGBA pixels. */
export const CHECK_LOOKS = Object.freeze([
  look('picture', 'The built-in picture', () => picture()),
  ...Object.keys(GRADE_PRESETS).filter(name => name !== 'original').map(name => look(`grade-${name}`, `Grade · ${name}`, () => gradePixels(picture(), W, H, name, { seed: 1 }))),
  ...Object.keys(FILM_LOOKS).map(name => look(`film-${name}`, `Film look · ${name}`, () => applyLut(picture(), W, H, filmLut(name)))),
  ...PRINT_LOOKS.map(name => look(`print-${name}`, `Print · ${name}`, () => printPixels(picture(), W, H, { look: name, scale: 2 }), 4)),
  ...GLITCH_EFFECTS.map(effect => look(`glitch-${effect}`, `Glitch · ${effect}`, () => glitchPixels(picture(), W, H, { effect, seed: 7 }))),
  ...TRANSITION_STYLES.map(style => look(`transition-${style}`, `Transition · ${style}`, () => composeTransition(picture(), picture(0.2), W, H, 0.4, { style }))),
  ...CAMERA_LOOK_EFFECTS.map(effect => look(`camera-${effect}`, `Camera look · ${effect}`, () => applyCameraLook(picture(), effect, 1))),
].map(Object.freeze));

function checkLook({ id, run, tolerance }, expected) {
  const want = expected[id] ?? wrong('No expected value is stored. Run node scripts/check-expected.mjs.');
  const got = describePixels(run());
  if (got.hash === want.hash) return 'Every byte matches.';
  const distance = gridDistance(got.grid, want.grid);
  return distance <= tolerance ? `Colors match within ${distance} of 255; some bytes differ.` : wrong(`Colors are up to ${distance} of 255 away from the expected picture.`);
}

// ---- Graphics card against the CPU ----
const gpuRun = options => ({ cpu: pixels => { if (options.grade) gradePixels(pixels, W, H, options.grade, { seed: 1 }); return options.lut ? applyLut(pixels, W, H, options.lut()) : pixels; }, gpu: (pixels, card) => card.run(pixels, W, H, { grade: options.grade ?? null, lut: options.lut?.() ?? null, seed: 1 }) });
// The card splits riso inks in 32-bit floats, which may flip a dot here and there on some cards.
const gpuPrint = name => ({ loose: name === 'riso' ? 0.005 : 0, cpu: pixels => printPixels(pixels, W, H, { look: name, scale: 2 }), gpu: (pixels, card) => card.print(pixels, W, H, { look: name, scale: 2 }) });
const GPU_PAIRS = [
  ...Object.keys(GRADE_PRESETS).filter(name => name !== 'original').map(name => [`gpu-grade-${name}`, `WebGPU = CPU · grade ${name}`, gpuRun({ grade: name })]),
  ...Object.keys(FILM_LOOKS).map(name => [`gpu-film-${name}`, `WebGPU = CPU · film look ${name}`, gpuRun({ lut: () => filmLut(name) })]),
  ...CAMERA_LOOK_EFFECTS.map(name => [`gpu-camera-${name}`, `WebGPU = CPU · camera look ${name}`, gpuRun({ lut: () => cameraLookLut(name, 1) })]),
  ...GPU_PRINT_LOOKS.map(name => [`gpu-print-${name}`, `WebGPU = CPU · print ${name}`, gpuPrint(name)]),
];
function card(env) {
  if (!env.pixels) skip(env.pixelsReason || 'This browser has no WebGPU.');
  if (env.pixels.backend !== 'webgpu') skip(`WebGPU is not in use: ${env.pixels.reason || 'no reason given'}`);
  return env.pixels;
}
// The processor switches to the CPU when the card fails, and the CPU always equals itself: that must not pass.
function samePixels(got, want, pixels, loose = 0) {
  if (pixels.backend !== 'webgpu') wrong(`The graphics card stopped during this check: ${pixels.reason}`);
  let most = 0, off = 0;
  for (let i = 0; i < want.length; i++) { const d = Math.abs(got[i] - want[i]); if (d > most) most = d; if (d > 1) off++; }
  if (most <= 1) return most ? 'Within 1 of 255 everywhere.' : 'Every byte matches.';
  const share = `${(off / want.length * 100).toFixed(2)}% of values are more than 1 of 255 away, ${most} at most.`;
  return off / want.length <= loose ? share : wrong(share);
}
const readCanvas = (env, canvas, width, height) => {
  const context = env.createCanvas(width, height).getContext('2d', { willReadFrequently: true });
  context.drawImage(canvas, 0, 0, width, height);
  return context.getImageData(0, 0, width, height).data;
};
const pictureCanvas = env => {
  const canvas = env.createCanvas(W, H), context = canvas.getContext('2d', { willReadFrequently: true }), image = context.createImageData(W, H);
  image.data.set(picture()); context.putImageData(image, 0, 0);
  return { canvas, context };
};
async function checkGpuFrame(env) {
  const pixels = card(env), { canvas, context } = pictureCanvas(env), target = env.createCanvas(W, H), lut = filmLut('matte');
  // What the canvas gives back is the source on both paths, so a browser that adds noise to canvas reads is judged by the canvas check.
  const want = applyLut(gradePixels(copy(context.getImageData(0, 0, W, H).data), W, H, 'warm', { seed: 1 }), W, H, lut);
  await pixels.frame(canvas, { target, grade: 'warm', lut, seed: 1 });
  return samePixels(readCanvas(env, target, W, H), want, pixels);
}
function checkCanvas(env) {
  const { context } = pictureCanvas(env), want = picture(), got = context.getImageData(0, 0, W, H).data;
  const off = want.reduce((sum, value, i) => sum + (value !== got[i]), 0);
  return off ? wrong(`${(off / want.length * 100).toFixed(1)}% of values changed between writing and reading. Some privacy settings add this noise.`) : 'Every byte matches.';
}

// ---- Video files ----
const COLORS = [[200, 60, 50], [40, 90, 190]], BLEED = 20;
/** The clip: two flat halves that swap places halfway, so a wrong size, order, length or color shows. */
function drawClip(context, frame, frames) {
  const { width, height } = CHECK_CLIP, swap = frame >= frames / 2;
  COLORS.forEach((color, side) => { context.fillStyle = `rgb(${color.join(',')})`; context.fillRect((side === 0) === swap ? width / 2 : 0, 0, width / 2, height); });
}
const FINISH = Object.freeze({ grade: 'noir', seed: 1 });
const finished = color => { const flat = new Uint8ClampedArray(64 * 64 * 4).map((_, i) => i % 4 === 3 ? 255 : color[i % 4]); return mean(gradePixels(flat, 64, 64, FINISH.grade, { seed: FINISH.seed })); };
function mean(pixels) { const sum = [0, 0, 0]; for (let i = 0; i < pixels.length; i++) if (i % 4 < 3) sum[i % 4] += pixels[i]; return sum.map(value => value / (pixels.length / 4)); }

async function checkFile(env, video, { finish = false, live = false, sound = false, signal }) {
  const { width, height, seconds } = CHECK_CLIP, recorded = video.engine === 'recorder';
  const clip = await env.readVideo(video.blob, { signal });
  let worst = 0;
  try {
    if (clip.width !== width || clip.height !== height) wrong(`The file is ${clip.width}×${clip.height}, not ${width}×${height}.`);
    // A recording runs on the clock, so its length may be a little off.
    if (!(Math.abs(clip.duration - seconds) <= (recorded ? 0.75 : 0.1))) wrong(`The file lasts ${Number(clip.duration).toFixed(2)} s, not ${seconds} s.`);
    for (const [part, at] of [[0, 0.2], [1, 0.8]]) {
      const pixels = await clip.pixelsAt(clip.duration * at, { signal });
      for (const side of [0, 1]) {
        const patch = new Uint8ClampedArray(64 * 64 * 4), left = width / 4 - 32 + side * width / 2;
        for (let y = 0; y < 64; y++) { const from = ((y + 64) * width + left) * 4; patch.set(pixels.subarray(from, from + 256), y * 256); }
        const color = COLORS[side ^ part], want = finish ? finished(color) : color, got = mean(patch);
        const distance = Math.max(...want.map((value, i) => Math.abs(value - got[i])));
        if (distance > BLEED) wrong(`${part ? 'Late' : 'Early'} in the clip, the ${side ? 'right' : 'left'} half is rgb(${got.map(Math.round).join(', ')}), not rgb(${want.map(Math.round).join(', ')}).`);
        worst = Math.max(worst, distance);
      }
    }
  } finally { clip.close(); }
  if (sound) await checkTone(env, video.blob, signal);
  const codec = video.videoCodec ? ` (${[video.videoCodec, video.audioCodec].filter(Boolean).join(' + ')})` : '';
  return `${video.extension.toUpperCase()}${codec}: size, length${sound ? ', sound' : ''} and ${finish ? 'finished ' : ''}colors are right, colors within ${Math.ceil(worst)} of 255.${live ? ` ${live} frames filmed.` : ''}`;
}
async function checkTone(env, blob, signal) {
  const audio = await env.decodeAudio(blob, { signal });
  if (!audio) wrong('The picture is right, but this browser found no sound it can decode in the file.');
  const samples = audio.getChannelData(0), rate = audio.sampleRate, from = Math.floor(rate * 0.5), to = Math.min(samples.length, Math.floor(rate * 1.3));
  let peak = 0, crossings = 0;
  for (let i = from + 1; i < to; i++) { peak = Math.max(peak, Math.abs(samples[i])); if (samples[i - 1] < 0 && samples[i] >= 0) crossings++; }
  const pitch = crossings / ((to - from) / rate);
  if (!(peak > 0.05)) wrong('The picture is right, but the sound is silent.');
  if (!(Math.abs(pitch - CHECK_CLIP.tone) <= CHECK_CLIP.tone * 0.05)) wrong(`The picture is right, but the sound is ${Math.round(pitch)} Hz, not ${CHECK_CLIP.tone} Hz.`);
}
function toneBuffer(env) {
  if (typeof env.scope.AudioBuffer !== 'function') skip('This browser has no Web Audio.');
  const rate = 48_000, buffer = new env.scope.AudioBuffer({ numberOfChannels: 2, length: rate * CHECK_CLIP.seconds, sampleRate: rate });
  for (const channel of [0, 1]) { const data = buffer.getChannelData(channel); for (let i = 0; i < data.length; i++) data[i] = Math.sin(2 * Math.PI * CHECK_CLIP.tone * i / rate) * 0.4; }
  return buffer;
}
function clipCanvas(env) {
  const { width, height, fps, seconds } = CHECK_CLIP, frames = fps * seconds, canvas = env.createCanvas(width, height), context = canvas.getContext('2d');
  drawClip(context, 0, frames); // Some browsers film only a canvas that has already been drawn on.
  return { canvas, frames, fps, render: frame => drawClip(context, frame, frames) };
}
const NO_WEBCODECS = {
  'webcodecs-missing': env => env.scope.isSecureContext === false ? 'WebCodecs needs https or localhost.' : 'This browser has no WebCodecs encoder.',
  'muxer-missing': () => 'No copy of mediabunny was found. The page README says how to add one.',
  'codec-missing': () => 'This browser cannot encode this format.',
};
const withFinish = (env, finish) => finish ? { ...FINISH, pixels: env.pixels ?? null } : null;
const encode = (format, { sound = false, finish = false } = {}) => async (env, { signal }) => {
  const { width, height, fps } = CHECK_CLIP;
  const probe = await probeVideoExport({ width, height, fps, audio: sound, format, mediabunny: env.mediabunny, env: env.scope });
  if (probe.engine !== 'webcodecs') skip(NO_WEBCODECS[probe.reason]?.(env) ?? 'WebCodecs cannot be used here.');
  const video = await exportCanvasVideo({ ...clipCanvas(env), probe, mediabunny: env.mediabunny, audio: sound ? toneBuffer(env) : null, finish: withFinish(env, finish), fallback: false, signal });
  return checkFile(env, video, { sound, finish, signal });
};
function recorderType(env, options) {
  const { MediaRecorder: Recorder } = env.scope;
  if (typeof Recorder !== 'function') skip('This browser has no MediaRecorder.');
  return chooseRecorderType(type => Recorder.isTypeSupported(type), options) ?? skip('This browser cannot record this format.');
}
const tooSlow = error => error?.code === 'finish-too-slow' ? skip('This device cannot finish frames in real time, so an app records without the finish.') : Promise.reject(error);
const record = (container, { sound = false, finish = false } = {}) => async (env, { signal }) => {
  const mimeType = recorderType(env, { audio: sound, container });
  const video = await recordCanvasVideo({ ...clipCanvas(env), mimeType, audio: sound ? toneBuffer(env) : null, finish: withFinish(env, finish), signal, env: env.scope }).catch(tooSlow);
  return checkFile(env, video, { sound, finish, signal });
};
async function recordLive(env, { signal }) {
  const { width, height, fps, seconds } = CHECK_CLIP, mimeType = recorderType(env, { audio: false }), frames = fps * seconds;
  const finisher = await createLiveFinisher({ width, height, fps, signal, finish: withFinish(env, true), createCanvas: env.createCanvas, render: (context, _, at) => drawClip(context, at * fps, frames) }).catch(tooSlow);
  let recorder;
  try {
    const stream = finisher.captureStream(), chunks = [];
    recorder = new env.scope.MediaRecorder(stream, { mimeType });
    recorder.addEventListener('dataavailable', event => { if (event.data?.size) chunks.push(event.data); });
    const stopped = new Promise((resolve, reject) => { recorder.addEventListener('stop', resolve, { once: true }); recorder.addEventListener('error', event => reject(event.error ?? new Error('The recorder stopped.')), { once: true }); });
    stopped.catch(() => {}); // Awaited below; an early error must not surface twice.
    recorder.start(250);
    const started = env.now();
    for (let at = 0; at < seconds; at = (env.now() - started) / 1000) { signal.throwIfAborted(); await finisher.draw(at); await env.pause(1000 / fps); }
    recorder.stop(); await stopped; stream.getTracks().forEach(track => track.stop());
    const mime = recorder.mimeType || mimeType, blob = new Blob(chunks, { type: mime });
    if (!blob.size) wrong('The recorder finished without a file.');
    return await checkFile(env, { blob, engine: 'recorder', extension: /mp4/.test(mime) ? 'mp4' : 'webm' }, { finish: true, live: finisher.frames, signal });
  } finally { if (recorder && recorder.state !== 'inactive') recorder.stop(); finisher.close(); }
}
const containers = Object.keys(VIDEO_EXPORT_FORMATS);
const VIDEO = [
  ...containers.map(name => [`encode-${name}`, `Encode ${name.toUpperCase()} frame by frame`, encode(name)]),
  ...containers.map(name => [`encode-${name}-sound`, `Encode ${name.toUpperCase()} with sound`, encode(name, { sound: true })]),
  ['encode-finish', 'Encode with a finish', encode('auto', { finish: true })],
  ...containers.map(name => [`record-${name}`, `Record ${name.toUpperCase()} in real time`, record(name)]),
  ['record-sound', 'Record with sound', record(undefined, { sound: true })],
  ['record-finish', 'Record with a finish', record(undefined, { finish: true })],
  ['record-live-finish', 'Film a live preview with a finish', recordLive],
];

/** Every check, in report order: `{ id, title, group, timeoutMs, run(env, { signal }) }`. `run` resolves to a sentence, or throws. */
export const CHECK_CASES = Object.freeze([
  ...CHECK_LOOKS.map(item => ({ id: item.id, title: item.title, group: 'looks', run: env => checkLook(item, env.expected ?? EXPECTED_LOOKS) })),
  { id: 'canvas', title: 'Canvas gives back what was drawn', group: 'canvas', run: checkCanvas },
  ...GPU_PAIRS.map(([id, title, pair]) => ({ id, title, group: 'gpu', run: async env => { const pixels = card(env), want = pair.cpu(picture()); return samePixels(await pair.gpu(picture(), pixels), want, pixels, pair.loose); } })),
  { id: 'gpu-frame', title: 'WebGPU = CPU · camera frame to canvas', group: 'gpu', run: checkGpuFrame },
  ...VIDEO.map(([id, title, run]) => ({ id, title, group: 'video', timeoutMs: 30_000, run })),
].map(item => Object.freeze({ timeoutMs: 15_000, ...item })));

/**
 * Run the checks one after another. A case that fails, hangs past its time limit or cannot run here is reported and the next one
 * starts; aborting `signal` stops and returns what finished. `onResult(result, { index, total })` fires after each case.
 */
export async function runChecks(env, { cases = CHECK_CASES, signal, onStart, onResult } = {}) {
  const results = [], total = cases.length, tell = (callback, ...values) => { try { callback?.(...values); } catch { /* A page callback never stops the checks. */ } };
  for (const [index, item] of cases.entries()) {
    if (signal?.aborted) break;
    tell(onStart, item, { index, total });
    const controller = new AbortController(), stop = () => controller.abort();
    signal?.addEventListener('abort', stop, { once: true });
    let timer, status = 'pass', detail;
    try {
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => { reject(new Error(`No answer after ${item.timeoutMs / 1000} s.`)); controller.abort(); }, item.timeoutMs);
        controller.signal.addEventListener('abort', () => reject(new Error('Stopped.')), { once: true });
      });
      detail = await Promise.race([Promise.resolve().then(() => item.run(env, { signal: controller.signal })), limit]);
    } catch (error) { status = error instanceof CheckSkip ? 'skip' : 'fail'; detail = String(error?.message || error); }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
    if (signal?.aborted) break;
    const result = Object.freeze({ id: item.id, title: item.title, group: item.group, status, detail });
    results.push(result); tell(onResult, result, { index, total });
  }
  return Object.freeze(results);
}

/** "Safari 18.1 · iPhone" from a `navigator`-like object. User agents are approximate, so check it before you share a table. */
export function browserName(nav = {}) {
  const agent = String(nav.userAgent ?? ''), names = [['Edg(?:A|iOS)?', 'Edge'], ['OPR', 'Opera'], ['SamsungBrowser', 'Samsung Internet'], ['FxiOS|Firefox', 'Firefox'], ['CriOS|(?:Headless)?Chrome', 'Chrome'], ['Version', 'Safari']];
  let name = 'Unknown browser';
  for (const [pattern, label] of names) { const found = new RegExp(`(?:${pattern})/(\\d+(?:\\.\\d+)?)`).exec(agent); if (found) { name = `${label} ${found[1]}`; break; } }
  // An iPad asks for desktop pages and calls itself a Mac; no Mac has a touch screen.
  const system = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) || (/Macintosh/.test(agent) && nav.maxTouchPoints > 1) ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux|CrOS/.test(agent) ? 'Linux' : null;
  return [name, system].filter(Boolean).join(' · ');
}
const WORDS = { pass: 'pass', fail: '**FAIL**', skip: 'not run' };
/** "52 passed, 1 failed, 3 not run" */
export const countChecks = results => { const count = status => results.filter(item => item.status === status).length; return `${count('pass')} passed, ${count('fail')} failed, ${count('skip')} not run`; };
/** The results as a Markdown table to paste into an issue, with `about` lines (browser, date, missing features) above it. */
export function formatCheckTable(results, about = []) {
  const clean = text => String(text).replace(/\s+/g, ' ').replace(/\|/g, '/');
  return [`**${countChecks(results)}**`, '', ...about.filter(Boolean).map(line => `- ${clean(line)}`), '', '| Check | Result | Detail |', '| --- | --- | --- |', ...results.map(item => `| ${clean(item.title)} | ${WORDS[item.status]} | ${clean(item.detail)} |`)].join('\n');
}
