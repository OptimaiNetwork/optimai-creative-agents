import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { CAMERA_LOOK_EFFECTS } from '../src/camera-renderer.mjs';
import { GRADE_PRESETS } from '../src/color-grade.mjs';
import { GLITCH_EFFECTS } from '../src/glitch.mjs';
import { GPU_PRINT_LOOKS, createGpuPixelProcessor } from '../src/gpu-pixels.mjs';
import { FILM_LOOKS } from '../src/lut.mjs';
import { PRINT_LOOKS } from '../src/print.mjs';
import { TRANSITION_STYLES } from '../src/transition.mjs';
import { RECORDER_VIDEO_TYPES, VIDEO_EXPORT_FORMATS } from '../src/video-export.mjs';
import { CHECK_CASES, CHECK_CLIP, CHECK_LOOKS, CheckSkip, browserName, countChecks, describePixels, formatCheckTable, gridDistance, runChecks } from '../examples/check/cases.mjs';
import { EXPECTED_LOOKS } from '../examples/check/expected.mjs';

const ids = group => CHECK_CASES.filter(item => item.group === group).map(item => item.id);
const only = (...names) => CHECK_CASES.filter(item => names.includes(item.id));
const grades = Object.keys(GRADE_PRESETS).filter(name => name !== 'original');

test('the case list covers every look, every GPU pair and every video export path', () => {
  assert.deepEqual(ids('looks'), ['picture', ...grades.map(name => `grade-${name}`), ...Object.keys(FILM_LOOKS).map(name => `film-${name}`), ...PRINT_LOOKS.map(name => `print-${name}`), ...GLITCH_EFFECTS.map(name => `glitch-${name}`), ...TRANSITION_STYLES.map(name => `transition-${name}`), ...CAMERA_LOOK_EFFECTS.map(name => `camera-${name}`)]);
  assert.deepEqual(ids('gpu'), [...grades.map(name => `gpu-grade-${name}`), ...Object.keys(FILM_LOOKS).map(name => `gpu-film-${name}`), ...CAMERA_LOOK_EFFECTS.map(name => `gpu-camera-${name}`), ...GPU_PRINT_LOOKS.map(name => `gpu-print-${name}`), 'gpu-frame']);
  const recorded = new Set(RECORDER_VIDEO_TYPES.map(type => /mp4/.test(type) ? 'mp4' : 'webm')), video = ids('video');
  for (const name of Object.keys(VIDEO_EXPORT_FORMATS)) assert.ok(video.includes(`encode-${name}`) && video.includes(`encode-${name}-sound`), name);
  for (const name of recorded) assert.ok(video.includes(`record-${name}`), name);
  for (const name of ['encode-finish', 'record-sound', 'record-finish', 'record-live-finish']) assert.ok(video.includes(name), name);
  assert.equal(new Set(CHECK_CASES.map(item => item.id)).size, CHECK_CASES.length);
});

test('every look has a current expected value, and no look could pass as another', () => {
  assert.deepEqual(Object.keys(EXPECTED_LOOKS), CHECK_LOOKS.map(item => item.id));
  for (const { id, run } of CHECK_LOOKS) assert.deepEqual(describePixels(run()), EXPECTED_LOOKS[id], `${id} changed. If you meant it, run node scripts/check-expected.mjs.`);
  for (const a of CHECK_LOOKS) for (const b of CHECK_LOOKS) if (a !== b) assert.ok(gridDistance(EXPECTED_LOOKS[a.id].grid, EXPECTED_LOOKS[b.id].grid) > a.tolerance, `${a.id} is too close to ${b.id}.`);
});

test('a look passes on a rounding difference and fails on a wrong color or a missing value', async () => {
  const [item] = only('grade-noir'), want = EXPECTED_LOOKS['grade-noir'];
  const shift = by => want.grid.slice(0, -2) + Math.abs(parseInt(want.grid.slice(-2), 16) + by).toString(16).padStart(2, '0');
  const check = async value => (await runChecks({ expected: { 'grade-noir': value } }, { cases: [item] }))[0];
  assert.deepEqual([(await check(want)).status, (await check({ hash: 'other', grid: shift(1) })).status, (await check({ hash: 'other', grid: shift(9) })).status], ['pass', 'pass', 'fail']);
  assert.match((await check({ hash: 'other', grid: shift(1) })).detail, /within 1 of 255; some bytes differ/);
  assert.match((await check(undefined)).detail, /check-expected/);
});

test('a case that throws, hangs or cannot run never stops the others', async () => {
  const seen = [], make = (id, run, timeoutMs = 1000) => ({ id, title: id, group: 'looks', timeoutMs, run });
  let aborted = false;
  const results = await runChecks({}, {
    cases: [make('throws', () => { throw new Error('broken'); }), make('rejects', async () => { throw undefined; }), make('hangs', (_, { signal }) => new Promise(() => signal.addEventListener('abort', () => { aborted = true; })), 20), make('skips', () => { throw new CheckSkip('not here'); }), make('fine', () => 'ok')],
    onStart: () => { throw new Error('page bug'); }, onResult: result => seen.push(result.id),
  });
  assert.deepEqual(results.map(item => item.status), ['fail', 'fail', 'fail', 'skip', 'pass']);
  assert.deepEqual(seen, ['throws', 'rejects', 'hangs', 'skips', 'fine']);
  assert.match(results[2].detail, /No answer after 0.02 s/); assert.ok(aborted, 'a case past its limit is told to stop');
  assert.equal(countChecks(results), '1 passed, 3 failed, 1 not run');
});

test('stopping returns what finished', async () => {
  const controller = new AbortController(), make = (id, run) => ({ id, title: id, group: 'looks', timeoutMs: 1000, run });
  const results = await runChecks({}, { signal: controller.signal, cases: [make('a', () => 'ok'), make('b', () => { controller.abort(); return new Promise(() => {}); }), make('c', () => 'ok')] });
  assert.deepEqual(results.map(item => item.id), ['a']);
});

test('without a graphics card, encoder or recorder, those checks say why and the looks still run', async () => {
  const canvas = () => ({ getContext: () => ({ fillRect() {} }) });
  const results = await runChecks({ scope: { isSecureContext: false }, pixelsReason: 'WebGPU needs https or localhost.', createCanvas: canvas }, { cases: CHECK_CASES.filter(item => item.group !== 'canvas') });
  for (const item of results) assert.equal(item.status, item.group === 'looks' ? 'pass' : 'skip', `${item.id}: ${item.detail}`);
  assert.equal(results.find(item => item.id === 'gpu-print-riso').detail, 'WebGPU needs https or localhost.');
  assert.match(results.find(item => item.id === 'encode-mp4').detail, /needs https or localhost/);
  const scope = { isSecureContext: true, VideoEncoder: class {}, VideoFrame: class {}, AudioEncoder: class {} };
  const [bare] = await runChecks({ scope, createCanvas: canvas }, { cases: only('encode-mp4') });
  assert.deepEqual([bare.status, /mediabunny/.test(bare.detail)], ['skip', true]);
});

test('the CPU standing in for the graphics card is never a pass', async () => {
  const fallen = await createGpuPixelProcessor({ gpu: null });
  assert.equal((await runChecks({ pixels: fallen }, { cases: only('gpu-grade-noir') }))[0].status, 'skip');
  // Lost during the check: the answer is right because the CPU gave it, so the check must fail.
  let backend = 'webgpu';
  const lost = { get backend() { return backend; }, reason: 'device lost', run: (...args) => { backend = 'cpu'; return fallen.run(...args); } };
  const [result] = await runChecks({ pixels: lost }, { cases: only('gpu-grade-noir') });
  assert.equal(result.status, 'fail'); assert.match(result.detail, /stopped during this check: device lost/);
  const wrong = { backend: 'webgpu', run: async pixels => pixels };
  assert.match((await runChecks({ pixels: wrong }, { cases: only('gpu-grade-noir') }))[0].detail, /more than 1 of 255 away/);
});

// Enough of a browser for the encoder path: the fake muxer writes one byte and the fake player shows whatever clip the test describes.
function browser(clip = {}) {
  const { width, height, seconds } = CHECK_CLIP, closed = [];
  class Output { constructor({ target }) { this.target = target; this.state = 'pending'; } addVideoTrack() {} addAudioTrack() {} async start() {} async finalize() { this.target.buffer = new ArrayBuffer(1); this.state = 'finalized'; } async cancel() { this.state = 'canceled'; } }
  const mediabunny = { Output, BufferTarget: class {}, Mp4OutputFormat: class {}, WebMOutputFormat: class {}, CanvasSource: class { async add() {} }, AudioBufferSource: class { async add() {} }, canEncodeVideo: async () => true, canEncodeAudio: async () => true };
  class AudioBuffer { constructor({ length, sampleRate }) { this.sampleRate = sampleRate; this.data = new Float32Array(length); } getChannelData() { return this.data; } }
  const shown = { width, height, duration: seconds, swap: true, ...clip };
  return { closed, mediabunny, scope: { VideoEncoder: class {}, VideoFrame: class {}, AudioEncoder: class {}, AudioBuffer }, createCanvas: (w, h) => ({ width: w, height: h, getContext: () => ({ fillRect() {} }) }),
    decodeAudio: async () => clip.sound === undefined ? Object.assign(new AudioBuffer({ length: 96_000, sampleRate: 48_000 }), { data: Float32Array.from({ length: 96_000 }, (_, i) => Math.sin(2 * Math.PI * 440 * i / 48_000) * 0.4) }) : clip.sound && Object.assign(new AudioBuffer({ length: 96_000, sampleRate: 48_000 }), { data: Float32Array.from({ length: 96_000 }, (_, i) => Math.sin(2 * Math.PI * clip.sound * i / 48_000) * 0.4) }),
    readVideo: async () => ({ width: shown.width, height: shown.height, duration: shown.duration, close: () => closed.push(true), pixelsAt: async at => {
      const colors = [[200, 60, 50], [40, 90, 190]], late = shown.swap && at >= seconds / 2, out = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < out.length; i += 4) out.set([...colors[((i / 4) % width >= width / 2) !== late ? 1 : 0], 255], i);
      return out;
    } }) };
}
test('a video file is judged by its size, length, order, colors and sound', async t => {
  // The finish draws on its own canvas; its picture does not matter here, because the fake player shows the unfinished colors.
  const saved = globalThis.OffscreenCanvas; t.after(() => { globalThis.OffscreenCanvas = saved; });
  globalThis.OffscreenCanvas = class { constructor(width, height) { Object.assign(this, { width, height }); } getContext() { return { clearRect() {}, drawImage() {}, putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; } };
  const check = async (clip, id = 'encode-mp4') => { const env = browser(clip), [result] = await runChecks(env, { cases: only(id) }); assert.equal(env.closed.length, 1, 'the player is released'); return result; };
  const good = await check(); assert.equal(good.status, 'pass', good.detail); assert.match(good.detail, /MP4 \(avc\): size, length and colors are right/);
  assert.equal((await check({}, 'encode-webm-sound')).status, 'pass');
  for (const [clip, words, id] of [[{ width: 300 }, /300×192, not 320×192/], [{ duration: 1 }, /lasts 1\.00 s, not 2 s/], [{ duration: NaN }, /lasts NaN/], [{ swap: false }, /Late in the clip, the left half/], [{ sound: null }, /no sound it can decode/, 'encode-mp4-sound'], [{ sound: 880 }, /8[78]\d Hz, not 440 Hz/, 'encode-mp4-sound'], [{}, /Early in the clip/, 'encode-finish']]) {
    const result = await check(clip, id); assert.equal(result.status, 'fail', result.detail); assert.match(result.detail, words);
  }
});

test('the table names the browser and stays one row per check', () => {
  const agent = (userAgent, maxTouchPoints = 0) => browserName({ userAgent, maxTouchPoints });
  assert.equal(agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'), 'Safari 18.1 · iPhone');
  assert.equal(agent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', 5), 'Safari 18.1 · iPad');
  assert.equal(agent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'), 'Firefox 140.0 · Mac');
  assert.equal(agent('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36'), 'Chrome 140.0 · Android');
  assert.equal(agent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0'), 'Edge 140.0 · Windows');
  assert.equal(browserName(), 'Unknown browser');
  const table = formatCheckTable([{ title: 'A | B', status: 'fail', detail: 'two\nlines | here' }, { title: 'C', status: 'skip', detail: 'no' }], ['Safari', null]);
  assert.match(table, /^\*\*0 passed, 1 failed, 1 not run\*\*\n\n- Safari\n\n\| Check/);
  assert.match(table, /\| A \/ B \| \*\*FAIL\*\* \| two lines \/ here \|\n\| C \| not run \| no \|$/);
});

test('the page uploads nothing and asks for no camera or microphone', async () => {
  const read = name => readFile(new URL(`../examples/check/${name}`, import.meta.url), 'utf8');
  const source = (await Promise.all(['app.mjs', 'cases.mjs', 'index.html'].map(read))).join('\n');
  assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|getUserMedia|https?:\/\//);
});
