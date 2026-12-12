import test from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { VISION_MODELS, getVisionAnalysisSize, normalizeVisionValues } from '../src/vision-runtime.mjs';
import { executeVisionTask, installVisionWorker, personMaskAlpha } from '../src/vision-processor.mjs';

let instance = 0;
const fresh = () => import(`../src/vision-runtime.mjs?test=${++instance}`);
function globals(values) {
  const old = new Map(Object.keys(values).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(values)) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
  return () => { for (const [key, descriptor] of old) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; };
}
const buffer = operation => new Uint8Array(VISION_MODELS[operation].bytes).buffer;
const hashCrypto = operation => ({ subtle: { digest: async () => Uint8Array.from(VISION_MODELS[operation].sha256.match(/../g), h => parseInt(h, 16)).buffer } });
const cache = bytes => ({ open: async () => ({ match: async () => bytes ? new Response(bytes) : null, delete: async () => true, put: async () => {} }) });
const pngFile = () => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'portrait.png', { type: 'image/png' });

test('reviewed models use fixed official version URLs, exact sizes and SHA256', () => {
  assert.equal(Object.keys(VISION_MODELS).length, 4);
  for (const m of Object.values(VISION_MODELS)) { assert.equal(new URL(m.url).origin, 'https://storage.googleapis.com'); assert.match(m.url, /\/float(16|32)\/1\//); assert.match(m.sha256, /^[a-f0-9]{64}$/); assert.ok(m.bytes > 200000 && m.bytes < 8000000); assert.ok(Object.isFrozen(m)); }
});
test('vision analysis dimensions preserve aspect and reject unbounded pixels', () => {
  assert.deepEqual(getVisionAnalysisSize(4096, 2048), { width: 1600, height: 800 });
  assert.deepEqual(getVisionAnalysisSize(100, 200), { width: 100, height: 200 });
  for (const [w, h] of [[0, 1], [1.5, 2], [4097, 4], [4096, 4096], [NaN, 2]]) assert.throws(() => getVisionAnalysisSize(w, h), /4096/);
});
test('cutout controls are bounded, ignore arbitrary properties and disallow external backgrounds', () => {
  assert.deepEqual(normalizeVisionValues('person-cutout'), { background: 'transparent', threshold: 0.5, softness: 0.12, edge: 'refined' });
  assert.equal(normalizeVisionValues('person-cutout', { edge: 'soft' }).edge, 'soft');
  assert.deepEqual(normalizeVisionValues('pose-reference', { url: 'https://example.com' }), {});
  for (const values of [{ background: 'url(https://example.com)' }, { threshold: 2 }, { softness: 0 }, { background: '#abc' }, { edge: 'sharp' }]) assert.throws(() => normalizeVisionValues('person-cutout', values));
  assert.throws(() => normalizeVisionValues('unknown'));
});
test('model status is local and never starts a network request', async () => {
  const restore = globals({ caches: cache(null), fetch: () => { throw Error('must not fetch'); } });
  try { const runtime = await fresh(); assert.equal((await runtime.getVisionModelStatus('person-cutout')).ready, false); } finally { restore(); }
});
test('explicit model download verifies fixed URL/hash, stores weights, reports progress', async () => {
  const restore = globals({ crypto: hashCrypto('person-cutout'), caches: cache(null) });
  const calls = [], progress = [];
  try {
    const runtime = await fresh();
    const result = await runtime.downloadVisionModel('person-cutout', { fetchImpl: async (url, options) => { calls.push({ url, options }); return new Response(buffer('person-cutout')); }, onProgress: p => progress.push(p.phase) });
    assert.equal(result.ready, true); assert.equal(calls.length, 1); assert.equal(calls[0].url, VISION_MODELS['person-cutout'].url); assert.equal(calls[0].options.redirect, 'error'); assert.equal(calls[0].options.credentials, 'omit'); assert.ok(progress.includes('verify')); assert.equal(progress.at(-1), 'ready');
    await runtime.downloadVisionModel('person-cutout', { fetchImpl: async () => { throw Error('should reuse local weights'); } });
  } finally { restore(); }
});
test('wrong size/hash downloads and redirect responses are rejected without caching', async () => {
  let writes = 0;
  const restore = globals({ crypto: { subtle: { digest: async () => new Uint8Array(32).buffer } }, caches: { open: async () => ({ match: async () => null, put: async () => { writes++; } }) } });
  try {
    for (const response of [new Response(new Uint8Array(20)), new Response(buffer('person-cutout')), { ok: true, redirected: true }]) {
      const runtime = await fresh(); await assert.rejects(runtime.downloadVisionModel('person-cutout', { fetchImpl: async () => response }), e => ['invalid-model', 'download-failed'].includes(e.code));
    }
    assert.equal(writes, 0);
  } finally { restore(); }
});
test('cancelled downloads never fetch or write a model', async () => {
  const runtime = await fresh(), abort = new AbortController(); abort.abort();
  await assert.rejects(runtime.downloadVisionModel('person-cutout', { signal: abort.signal, fetchImpl: async () => { throw Error('must not fetch'); } }), { name: 'AbortError' });
});
test('concurrent model consumers share one download and one caller cancellation leaves other consumers running', async () => {
  let fetches = 0, writes = 0, resolveFetch, underlyingSignal;
  const restore = globals({ crypto: hashCrypto('face-reference'), caches: { open: async () => ({ match: async () => null, put: async () => { writes++; } }) } });
  try {
    const runtime = await fresh(), abort = new AbortController();
    const fetchImpl = async (_url, options) => { fetches++; underlyingSignal = options.signal; return new Promise(resolve => { resolveFetch = resolve; }); };
    const first = runtime.downloadVisionModel('face-reference', { signal: abort.signal, fetchImpl });
    const firstFailure = assert.rejects(first, { name: 'AbortError' });
    const second = runtime.loadVisionModelBuffer('face-reference', { fetchImpl });
    for (let i = 0; i < 12; i++) await Promise.resolve(); assert.equal(fetches, 1);
    abort.abort(); await firstFailure; assert.equal(underlyingSignal.aborted, false, 'one cancelled consumer must not cancel another');
    resolveFetch(new Response(buffer('face-reference'))); assert.equal((await second).byteLength, VISION_MODELS['face-reference'].bytes); assert.equal(writes, 1);
  } finally { restore(); }
});
test('when every consumer cancels, the shared fetch aborts and a later retry starts a clean job', async () => {
  let fetches = 0, writes = 0; const requests = [];
  const restore = globals({ crypto: hashCrypto('face-reference'), caches: { open: async () => ({ match: async () => null, put: async () => { writes++; } }) } });
  try {
    const runtime = await fresh(), a = new AbortController(), b = new AbortController();
    const fetchImpl = async (_url, options) => { fetches++; return new Promise((resolve, reject) => { requests.push({ resolve, signal: options.signal }); options.signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true }); }); };
    const first = runtime.downloadVisionModel('face-reference', { signal: a.signal, fetchImpl }), second = runtime.downloadVisionModel('face-reference', { signal: b.signal, fetchImpl });
    const failures = [assert.rejects(first, { name: 'AbortError' }), assert.rejects(second, { name: 'AbortError' })];
    for (let i = 0; i < 12; i++) await Promise.resolve(); assert.equal(fetches, 1);
    a.abort(); b.abort(); await Promise.all(failures); assert.equal(requests[0].signal.aborted, true); assert.equal(writes, 0);
    const retry = runtime.loadVisionModelBuffer('face-reference', { fetchImpl }); for (let i = 0; i < 12; i++) await Promise.resolve(); assert.equal(fetches, 2);
    requests[1].resolve(new Response(buffer('face-reference'))); await retry; assert.equal(writes, 1);
  } finally { restore(); }
});
test('owned verified model buffers share cache and memory with image vision without another download', async () => {
  let fetches = 0;
  const restore = globals({ crypto: hashCrypto('face-reference'), caches: cache(null) });
  try {
    const runtime = await fresh();
    const first = await runtime.loadVisionModelBuffer('face-reference', { fetchImpl: async () => { fetches++; return new Response(buffer('face-reference')); } });
    assert.equal(first.byteLength, VISION_MODELS['face-reference'].bytes); new Uint8Array(first)[0] = 42;
    const second = await runtime.loadVisionModelBuffer('face-reference', { downloadIfMissing: false, fetchImpl: () => assert.fail('cached request must not fetch') });
    assert.notEqual(first, second); assert.equal(new Uint8Array(second)[0], 0); assert.equal(fetches, 1); assert.equal((await runtime.getVisionModelStatus('face-reference')).ready, true);
  } finally { restore(); }
});
test('cache-only model access and aborted buffer loads never start a network request', async () => {
  const restore = globals({ caches: cache(null) });
  try {
    const runtime = await fresh(); const options = { downloadIfMissing: false, fetchImpl: () => assert.fail('cache-only mode must not fetch') };
    await assert.rejects(runtime.loadVisionModelBuffer('face-reference', options), { code: 'model-missing' });
    const abort = new AbortController(); abort.abort();
    await assert.rejects(runtime.loadVisionModelBuffer('face-reference', { ...options, signal: abort.signal }), { name: 'AbortError' });
  } finally { restore(); }
});
test('cached model responses are bounded even without content-length and corrupt caches are discarded', async () => {
  let deleted = 0;
  const restore = globals({ crypto: hashCrypto('face-reference'), caches: { open: async () => ({ match: async () => new Response(new Uint8Array(VISION_MODELS['face-reference'].bytes + 1)), delete: async () => { deleted++; } }) } });
  try { const runtime = await fresh(); await assert.rejects(runtime.loadVisionModelBuffer('face-reference', { downloadIfMissing: false }), { code: 'model-missing' }); assert.equal(deleted, 1); } finally { restore(); }
});
test('cancelling a stalled cache read closes its stream and returns immediately without fetching', async () => {
  let cancelled = 0;
  const restore = globals({ caches: { open: async () => ({ match: async () => new Response(new ReadableStream({ cancel() { cancelled++; } })) }) } });
  try {
    const runtime = await fresh(), abort = new AbortController();
    const pending = runtime.loadVisionModelBuffer('face-reference', { signal: abort.signal, downloadIfMissing: false, fetchImpl: () => assert.fail('cancellation cannot fetch') });
    for (let i = 0; i < 5; i++) await Promise.resolve(); abort.abort();
    await assert.rejects(pending, { name: 'AbortError' }); assert.equal(cancelled, 1);
  } finally { restore(); }
});
test('worker inference refuses missing weights or a remote WASM origin', async () => {
  const restore = globals({ location: { origin: 'https://studio.example' }, caches: cache(null) });
  try {
    const runtime = await fresh(), workerFactory = () => { throw Error('must not start'); };
    await assert.rejects(runtime.runBrowserVision('pose-reference', pngFile(), {}, { workerFactory, wasmBaseUrl: '/vendor/vision' }), { code: 'model-missing' });
    await assert.rejects(runtime.runBrowserVision('pose-reference', pngFile(), {}, { workerFactory, wasmBaseUrl: 'https://other.example/vision' }), { code: 'invalid-runtime' });
  } finally { restore(); }
});
function workerFixture(onPost) {
  const counts = { closed: 0, terminated: 0, posts: 0 };
  class WorkerMock { terminate() { counts.terminated++; } postMessage(data) { counts.posts++; onPost(this, data); } }
  const restore = globals({ File, Worker: WorkerMock, OffscreenCanvas: class {}, crypto: hashCrypto('person-cutout'), caches: cache(buffer('person-cutout')), location: { origin: 'http://localhost' }, createImageBitmap: async () => ({ width: 800, height: 600, close() { counts.closed++; } }) });
  return { restore, counts, workerFactory: () => new WorkerMock() };
}
test('successful worker output is bounded and the worker is released', async () => {
  const f = workerFixture(worker => queueMicrotask(() => worker.onmessage({ data: { type: 'result', result: { blob: new Blob(['png'], { type: 'image/png' }), width: 800, height: 600, analysis: { kind: 'person-segmentation' } } } })));
  try { const runtime = await fresh(); const output = await runtime.runBrowserVision('person-cutout', pngFile(), {}, { workerFactory: f.workerFactory, wasmBaseUrl: '/vendor/vision' }); assert.equal(output.provider, 'mediapipe'); assert.equal(output.originalSize.width, 800); assert.equal(f.counts.terminated, 1); assert.equal(f.counts.posts, 1); } finally { f.restore(); }
});
test('cancellation terminates in-flight worker inference', async () => {
  const abort = new AbortController(); const f = workerFixture(() => queueMicrotask(() => abort.abort()));
  try { const runtime = await fresh(); await assert.rejects(runtime.runBrowserVision('person-cutout', pngFile(), {}, { signal: abort.signal, workerFactory: f.workerFactory, wasmBaseUrl: '/vendor/vision' }), { name: 'AbortError' }); assert.equal(f.counts.terminated, 1); } finally { f.restore(); }
});
test('invalid images and malformed worker results do not escape resource limits', async () => {
  const f = workerFixture(worker => queueMicrotask(() => worker.onmessage({ data: { type: 'result', result: { blob: new Blob(['png'], { type: 'image/png' }), width: 2000, height: 600, analysis: {} } } })));
  try {
    const runtime = await fresh();
    await assert.rejects(runtime.runBrowserVision('person-cutout', new File(['wrong'], 'bad.png', { type: 'image/png' }), {}, { workerFactory: f.workerFactory, wasmBaseUrl: '/vendor/vision' }), { code: 'invalid-image' }); assert.equal(f.counts.posts, 0);
    await assert.rejects(runtime.runBrowserVision('person-cutout', pngFile(), {}, { workerFactory: f.workerFactory, wasmBaseUrl: '/vendor/vision' }), { code: 'invalid-result' }); assert.equal(f.counts.terminated, 1);
  } finally { f.restore(); }
});
test('transfer failure closes the untransferred bitmap and worker', async () => {
  const f = workerFixture(() => { throw Error('DataCloneError'); });
  try { const runtime = await fresh(); await assert.rejects(runtime.runBrowserVision('person-cutout', pngFile(), {}, { workerFactory: f.workerFactory, wasmBaseUrl: '/vendor/vision' }), { code: 'inference-failed' }); assert.equal(f.counts.closed, 1); assert.equal(f.counts.terminated, 1); } finally { f.restore(); }
});
test('mask alpha has smooth, bounded and non-finite-safe transitions', () => {
  assert.equal(personMaskAlpha(0), 0); assert.equal(personMaskAlpha(1), 255); assert.equal(personMaskAlpha(0.5), 128); assert.equal(personMaskAlpha(NaN), 0);
  assert.ok(personMaskAlpha(0.45) < personMaskAlpha(0.55));
});
function processorFixture(operation, fail) {
  const counts = { tasks: 0, results: 0, bitmaps: 0 }, points = Array.from({ length: operation === 'pose-reference' ? 33 : 478 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 1 }));
  const context = { drawImage() {}, createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4) }; }, getImageData(x, y, w, h) { counts.read = [w, h]; return { data: Uint8ClampedArray.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? 255 : (i >> 2) % w < w / 2 ? 220 : 40), width: w, height: h }; }, putImageData(image) { counts.written = image.data.filter((v, i) => i % 4 === 3 && v > 0).length; }, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, arc() {}, fill() {} };
  class Canvas { constructor(w, h) { this.width = w; this.height = h; } getContext() { return context; } async convertToBlob() { return new Blob(['png'], { type: 'image/png' }); } }
  const inference = operation === 'person-cutout' ? { confidenceMasks: [...(fail === 'single-mask' ? [] : [null]), { width: 32, height: 2, getAsFloat32Array: () => Float32Array.from({ length: 64 }, (_, i) => i % 32 < 16 ? 1 : 0) }], close() { counts.results++; } } : operation === 'pose-reference' ? { landmarks: fail === 'empty' ? [] : [points], worldLandmarks: [points], close() { counts.results++; } } : { faceLandmarks: [points], faceBlendshapes: [{ categories: [{ categoryName: 'mouthSmileLeft', score: 0.1 }] }] };
  const task = { segment() { if (fail === 'inference') throw Error('model failure'); return inference; }, detect() { if (fail === 'inference') throw Error('model failure'); return inference; }, close() { counts.tasks++; } };
  const factory = { createFromOptions: async () => task, POSE_CONNECTIONS: [{ start: 0, end: 1 }], FACE_LANDMARKS_CONTOURS: [{ start: 0, end: 1 }] };
  const vision = { FilesetResolver: { isSimdSupported: async () => true, forVisionTasks: async () => ({}) }, ImageSegmenter: factory, PoseLandmarker: factory, FaceLandmarker: factory };
  const restore = globals({ crypto: hashCrypto(operation), OffscreenCanvas: Canvas, location: { origin: 'http://localhost' } });
  return { counts, restore, options: { vision, operation, bitmap: { width: 800, height: 600, close() { counts.bitmaps++; } }, modelBuffer: buffer(operation), wasmBaseUrl: 'http://localhost/vendor/vision' } };
}
test('segmentation closes masks, task and bitmap and returns an actual alpha image', async () => {
  const f = processorFixture('person-cutout');
  f.options.values = { edge: 'soft' };
  try { const result = await executeVisionTask(f.options); assert.equal(result.analysis.personCoverage, 0.5); assert.equal(result.analysis.edge, 'soft'); assert.equal(result.analysis.refinement, undefined); assert.equal(f.counts.read, undefined); assert.equal(result.blob.type, 'image/png'); assert.deepEqual([f.counts.tasks, f.counts.results, f.counts.bitmaps], [1, 1, 1]); } finally { f.restore(); }
});
test('person cutout refines the mask against the full-size photo by default', async () => {
  const f = processorFixture('person-cutout');
  try {
    const result = await executeVisionTask(f.options), { analysis } = result;
    assert.equal(analysis.edge, 'refined'); assert.equal(analysis.refinement.method, 'guided-filter'); assert.deepEqual(analysis.refinement.workSize, [512, 384]);
    assert.deepEqual(f.counts.read, [800, 600]);
    // The coarse mask is opaque on its left half and the photo changes colour halfway: the left half is kept, to within a few columns.
    assert.ok(Math.abs(analysis.personCoverage - 0.5) < 0.01, String(analysis.personCoverage)); assert.ok(Math.abs(f.counts.written / 600 - 400) <= 8, String(f.counts.written / 600));
    assert.deepEqual({ tasks: f.counts.tasks, results: f.counts.results, bitmaps: f.counts.bitmaps }, { tasks: 1, results: 1, bitmaps: 1 });
  } finally { f.restore(); }
});
test('the reviewed binary Selfie Segmenter uses its single foreground confidence mask', async () => {
  const f = processorFixture('person-cutout','single-mask');
  try { const result = await executeVisionTask(f.options); assert.ok(Math.abs(result.analysis.personCoverage-0.5)<0.05); assert.equal(result.blob.type,'image/png'); assert.deepEqual([f.counts.tasks,f.counts.results,f.counts.bitmaps],[1,1,1]); } finally { f.restore(); }
});

test('pose and face processors produce all real provider landmarks and bounded rig values', async () => {
  for (const operation of ['pose-reference', 'face-reference']) {
    const f = processorFixture(operation);
    try { const result = await executeVisionTask(f.options); assert.equal(result.analysis.landmarks.length, operation === 'pose-reference' ? 33 : 478); assert.equal(f.counts.tasks, 1); assert.equal(f.counts.bitmaps, 1); if (operation === 'face-reference') assert.deepEqual(result.analysis.blendshapes, [{ name: 'mouthSmileLeft', score: 0.1 }]); } finally { f.restore(); }
  }
});
test('provider errors and no-subject outcomes close every allocated resource', async () => {
  for (const fail of ['inference', 'empty']) {
    const f = processorFixture('pose-reference', fail);
    try { await assert.rejects(executeVisionTask(f.options)); assert.equal(f.counts.tasks, 1); assert.equal(f.counts.bitmaps, 1); if (fail === 'empty') assert.equal(f.counts.results, 1); } finally { f.restore(); }
  }
});
test('vision progress uses the canonical stages with byte counts, keeping the legacy phase', async () => {
  const restore = globals({ crypto: hashCrypto('person-cutout'), caches: cache(null) });
  try {
    const runtime = await fresh(), events = [];
    await runtime.downloadVisionModel('person-cutout', { fetchImpl: async () => new Response(buffer('person-cutout')), onProgress: event => events.push(event) });
    const bytes = VISION_MODELS['person-cutout'].bytes, downloads = events.filter(event => event.stage === 'download');
    assert.deepEqual(downloads[0], { stage: 'download', phase: 'download', message: `Downloading ${VISION_MODELS['person-cutout'].name} weights.`, progress: 0, loaded: 0, total: bytes });
    assert.deepEqual([downloads.at(-1).loaded, downloads.at(-1).total, downloads.at(-1).progress], [bytes, bytes, 1]);
    assert.ok(events.every(event => event.stage === event.phase));
    assert.deepEqual(events.slice(-2).map(event => event.stage), ['verify', 'ready']);
  } finally { restore(); }
  const bitmap = { width: 64, height: 48, close() {} };
  const restoreRun = globals({ crypto: hashCrypto('person-cutout'), caches: cache(buffer('person-cutout')), createImageBitmap: async () => bitmap, location: { origin: 'https://studio.example' }, Worker: class {}, OffscreenCanvas: class {} });
  try {
    const runtime = await fresh(), events = [];
    const workerFactory = () => ({ terminate() {}, postMessage() {
      for (const phase of ['initialize', 'analyze', 'render']) this.onmessage({ data: { type: 'progress', phase, message: phase } });
      this.onmessage({ data: { type: 'result', result: { blob: new Blob(['png'], { type: 'image/png' }), width: 64, height: 48, analysis: {} } } });
    } });
    const result = await runtime.runBrowserVision('person-cutout', pngFile(), {}, { workerFactory, wasmBaseUrl: '/vendor/vision', onProgress: event => events.push(event) });
    assert.equal(result.width, 64);
    assert.deepEqual(events.map(event => [event.stage, event.phase]), [['prepare', 'prepare'], ['warmup', 'initialize'], ['analyze', 'analyze'], ['render', 'render']], 'the worker\'s initialize is the model warming up');
  } finally { restoreRun(); }
});

// Tap to select (MagicTouch): one picture stays open for many taps.
test('tap selection is pinned to the official MagicTouch file and takes a point inside the picture', async () => {
  const model = VISION_MODELS['object-select'];
  assert.deepEqual([model.id, model.bytes, model.sha256], ['magic-touch-v1', 6227884, 'e24338a717c1b7ad8d159666677ef400babb7f33b8ad60c4d96db4ecf694cd25']);
  assert.equal(model.url, 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite');
  assert.deepEqual(normalizeVisionValues('object-select', { x: 0.25, y: 1, url: 'https://example.com' }), { x: 0.25, y: 1 });
  for (const values of [undefined, {}, { x: 0.5 }, { x: -0.1, y: 0.5 }, { x: 0.5, y: 1.01 }, { x: '0.5', y: 0.5 }, { x: NaN, y: 0 }]) assert.throws(() => normalizeVisionValues('object-select', values), { code: 'invalid-options' });
  const restore = globals({ location: { origin: 'http://localhost' }, caches: cache(null) });
  try {
    const runtime = await fresh(), options = { workerFactory: () => assert.fail('must not start'), wasmBaseUrl: '/vendor/vision' };
    await assert.rejects(runtime.runBrowserVision('object-select', pngFile(), { x: 0.5, y: 0.5 }, options), { code: 'invalid-operation' });
    await assert.rejects(runtime.openObjectSelect(pngFile(), options), { code: 'model-missing' }, 'opening a picture never downloads the model');
    await assert.rejects(runtime.openObjectSelect(pngFile(), { ...options, wasmBaseUrl: 'https://other.example/vision' }), { code: 'invalid-runtime' });
  } finally { restore(); }
});
function selectFixture(answer = (data) => ({ type: 'selected', id: data.id, result: { width: 4, height: 2, alpha: Uint8Array.of(0, 255, 255, 0, 0, 200, 90, 0), coverage: 0.375 } })) {
  const counts = { workers: 0, terminated: 0, copies: 0, copiesClosed: 0, sourceClosed: 0 }, posts = [];
  class Bitmap { constructor(width, height, own) { this.width = width; this.height = height; this.own = own; } close() { this.own ? counts.copiesClosed++ : counts.sourceClosed++; } }
  class WorkerMock {
    constructor() { counts.workers++; }
    terminate() { counts.terminated++; }
    postMessage(data) {
      posts.push(data);
      if (data.type === 'open') queueMicrotask(() => { this.onmessage?.({ data: { type: 'progress', phase: 'initialize', message: 'Starting' } }); this.onmessage?.({ data: { type: 'opened', id: data.id, width: data.bitmap.width, height: data.bitmap.height } }); });
      if (data.type === 'select') { const reply = answer(data); if (reply) queueMicrotask(() => this.onmessage?.({ data: reply })); }
    }
  }
  const restore = globals({ File, Worker: WorkerMock, OffscreenCanvas: class {}, ImageBitmap: Bitmap, crypto: hashCrypto('object-select'), caches: cache(buffer('object-select')), location: { origin: 'http://localhost' }, fetch: () => assert.fail('a tap never fetches'),
    createImageBitmap: async (source, options) => { counts.copies++; return new Bitmap(options?.resizeWidth ?? source.width ?? 800, options?.resizeHeight ?? source.height ?? 600, true); } });
  return { restore, counts, posts, Bitmap, options: { workerFactory: () => new WorkerMock(), wasmBaseUrl: '/vendor/vision' } };
}
test('one picture stays open: many taps share one worker, one model load and one image copy', async () => {
  const f = selectFixture(), events = [];
  try {
    const runtime = await fresh(), picture = new f.Bitmap(4000, 3000, false);
    const session = await runtime.openObjectSelect(picture, { ...f.options, onProgress: event => events.push(event.stage) });
    assert.deepEqual([f.posts[0].bitmap.width, f.posts[0].bitmap.height], [1024, 768], 'a large picture is sent at tap-selection size');
    const first = await session.select({ x: 0.4, y: 0.3 }), second = await session.select({ x: 0.9, y: 0.9 });
    assert.deepEqual([first.width, first.height, first.coverage], [4, 2, 0.375]);
    assert.ok(first.alpha instanceof Uint8Array && first.alpha.length === 8, 'the selection is a mask, one byte per pixel');
    assert.deepEqual(f.posts.map(post => post.type), ['open', 'select', 'select']);
    assert.equal(f.posts[0].modelBuffer.byteLength, VISION_MODELS['object-select'].bytes);
    assert.deepEqual([f.posts[1].x, f.posts[1].y, 'bitmap' in f.posts[1], 'modelBuffer' in f.posts[1]], [0.4, 0.3, false, false], 'a tap sends only its point');
    assert.deepEqual([f.counts.workers, f.counts.copies, f.counts.sourceClosed, f.counts.terminated], [1, 1, 0, 0], 'the caller keeps its own bitmap');
    assert.deepEqual(events, ['prepare', 'warmup', 'analyze', 'analyze']);
    await assert.rejects(session.select({ x: 2, y: 0 }), { code: 'invalid-options' });
    session.dispose(); session.dispose();
    assert.equal(f.counts.terminated, 1); assert.equal(f.posts.at(-1).type, 'close');
    await assert.rejects(session.select({ x: 0.5, y: 0.5 }), { code: 'closed' });
  } finally { f.restore(); }
});
test('a cancelled, refused or malformed tap leaves the open picture usable; a file is decoded once', async () => {
  let mode = 'hang';
  const f = selectFixture(data => mode === 'hang' ? null : mode === 'none' ? { type: 'error', id: data.id, code: 'no-subject', message: 'Nothing clear was found at that point.' } : mode === 'bad' ? { type: 'selected', id: data.id, result: { width: 4, height: 2, alpha: new Uint8Array(3), coverage: 0.1 } } : { type: 'selected', id: data.id, result: { width: 1, height: 1, alpha: Uint8Array.of(255), coverage: 1 } });
  try {
    const runtime = await fresh(), session = await runtime.openObjectSelect(pngFile(), f.options), abort = new AbortController();
    assert.deepEqual([f.posts[0].bitmap.width, f.posts[0].bitmap.height, f.counts.copies], [800, 600, 1], 'a small file is used as decoded');
    const hanging = assert.rejects(session.select({ x: 0.5, y: 0.5 }, { signal: abort.signal }), { name: 'AbortError' }); abort.abort(); await hanging;
    mode = 'none'; await assert.rejects(session.select({ x: 0.5, y: 0.5 }), { code: 'no-subject' });
    mode = 'bad'; await assert.rejects(session.select({ x: 0.5, y: 0.5 }), { code: 'invalid-result' });
    mode = 'ok'; assert.equal((await session.select({ x: 0.5, y: 0.5 })).coverage, 1);
    assert.deepEqual([f.counts.workers, f.counts.terminated], [1, 0]);
    mode = 'hang'; const pending = assert.rejects(session.select({ x: 0.1, y: 0.1 }), { name: 'AbortError' }); session.dispose(); await pending;
    assert.equal(f.counts.terminated, 1);
    // A host worker that cannot load its runtime answers without an id.
    const broken = { terminate() { f.counts.terminated++; }, postMessage() { queueMicrotask(() => this.onmessage?.({ data: { type: 'error', code: 'invalid-runtime', message: 'The local vision runtime could not load.' } })); } };
    await assert.rejects(runtime.openObjectSelect(pngFile(), { ...f.options, workerFactory: () => broken }), { code: 'invalid-runtime' }); assert.equal(f.counts.terminated, 2);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(runtime.openObjectSelect(pngFile(), { ...f.options, signal: cancelled.signal }), { name: 'AbortError' }); assert.equal(f.counts.workers, 1);
  } finally { f.restore(); }
});
function selectTaskFixture({ masks, withLegacy = true } = {}) {
  const counts = { created: 0, segments: [], tasks: 0, results: 0, bitmaps: 0, drawn: null };
  class Canvas { constructor(w, h) { this.width = w; this.height = h; } getContext() { return { drawImage: (_bitmap, _x, _y, w, h) => { counts.drawn = [w, h]; } }; } }
  // A 10×10 confidence mask with a confident 4×4 square at (2..5, 2..5).
  const square = { width: 10, height: 10, getAsFloat32Array: () => Float32Array.from({ length: 100 }, (_, i) => (i % 10 >= 2 && i % 10 <= 5 && i >= 20 && i < 60 ? 0.9 : i === 99 ? NaN : 0.02)) };
  const task = { segment(canvas, roi) { counts.segments.push(roi); return { confidenceMasks: masks ?? [square], close() { counts.results++; } }; }, close() { counts.tasks++; } };
  const vision = { FilesetResolver: { isSimdSupported: async () => true, forVisionTasks: async () => ({}) }, ...(withLegacy ? { InteractiveSegmenterLegacy: { createFromOptions: async (_fileset, options) => { counts.created++; counts.options = options; return task; } } } : {}), InteractiveSegmenter: { createFromOptions: () => assert.fail('the split-mode task needs a different model') } };
  const restore = globals({ crypto: hashCrypto('object-select'), OffscreenCanvas: Canvas, location: { origin: 'http://localhost' } });
  return { counts, restore, vision, options: () => ({ vision, bitmap: { width: 2048, height: 1024, close() { counts.bitmaps++; } }, modelBuffer: buffer('object-select'), wasmBaseUrl: 'http://localhost/vendor/vision' }) };
}
async function openedWorker(f, options = f.options()) {
  const sent = [], scope = { postMessage: (message, transfer) => sent.push({ message, transfer }) };
  installVisionWorker(f.vision, scope);
  await scope.onmessage({ data: { type: 'open', id: 1, operation: 'object-select', ...options } });
  return { sent, scope, tap: async (id, x, y) => { await scope.onmessage({ data: { type: 'select', id, x, y } }); return sent.at(-1).message; } };
}
test('the worker loads MagicTouch once, runs it per tap at the keypoint and answers with a mask', async () => {
  const f = selectTaskFixture();
  try {
    const sent = [], scope = { postMessage: (message, transfer) => sent.push({ message, transfer }) };
    installVisionWorker(f.vision, scope);
    await scope.onmessage({ data: { type: 'select', id: 1, x: 0.35, y: 0.35 } });
    assert.deepEqual([sent[0].message.type, sent[0].message.id, sent[0].message.code], ['error', 1, 'closed'], 'a tap before a picture is open is refused');
    await scope.onmessage({ data: { type: 'open', id: 2, operation: 'object-select', ...f.options() } });
    assert.deepEqual(sent.slice(1).map(item => [item.message.type, item.message.id]), [['progress', undefined], ['opened', 2]]);
    assert.deepEqual([sent[2].message.width, sent[2].message.height, f.counts.drawn, f.counts.bitmaps], [1024, 512, [1024, 512], 1], 'the picture is drawn once and its bitmap released');
    assert.deepEqual([f.counts.options.baseOptions.delegate, f.counts.options.outputConfidenceMasks, f.counts.options.baseOptions.modelAssetBuffer.byteLength], ['CPU', true, 6227884]);
    await scope.onmessage({ data: { type: 'select', id: 3, x: 0.35, y: 0.35 } });
    const hit = sent[3].message.result;
    assert.deepEqual([sent[3].message.type, sent[3].message.id, hit.width, hit.height, hit.coverage, hit.alpha[22], hit.alpha[0], hit.alpha[99]], ['selected', 3, 10, 10, 0.16, 229, 5, 0]);
    assert.equal(sent[3].transfer[0], hit.alpha.buffer, 'the mask is transferred, not copied');
    await scope.onmessage({ data: { type: 'select', id: 4, x: 0.95, y: 0.95 } });
    assert.deepEqual([sent[4].message.id, sent[4].message.code], [4, 'no-subject'], 'the selection must include the tap');
    await scope.onmessage({ data: { type: 'select', id: 5, x: 4, y: 0 } });
    assert.equal(sent[5].message.code, 'invalid-options');
    await scope.onmessage({ data: { type: 'open', id: 6, operation: 'object-select', ...f.options() } });
    assert.equal(sent.length, 6, 'one picture per worker');
    assert.deepEqual(f.counts.segments, [{ keypoint: { x: 0.35, y: 0.35 } }, { keypoint: { x: 0.95, y: 0.95 } }]);
    assert.deepEqual([f.counts.created, f.counts.results, f.counts.tasks], [1, 2, 0], 'one model for every tap; each result is released');
    await scope.onmessage({ data: { type: 'close' } }); assert.equal(f.counts.tasks, 1);
    await scope.onmessage({ data: { type: 'select', id: 7, x: 0.35, y: 0.35 } });
    assert.equal(sent.at(-1).message.code, 'closed');
  } finally { f.restore(); }
});
test('the tap worker uses the subject mask when background comes first, and fails closed', async () => {
  const subject = { width: 2, height: 1, getAsFloat32Array: () => Float32Array.of(1, 0) }, background = { width: 2, height: 1, getAsFloat32Array: () => Float32Array.of(0, 1) };
  const two = selectTaskFixture({ masks: [background, subject] });
  try { assert.deepEqual(Array.from((await (await openedWorker(two)).tap(2, 0.1, 0.5)).result.alpha), [255, 0]); } finally { two.restore(); }
  const wrong = selectTaskFixture({ masks: [{ width: 3, height: 3, getAsFloat32Array: () => new Float32Array(4) }] });
  try { assert.equal((await (await openedWorker(wrong)).tap(2, 0.5, 0.5)).code, 'invalid-result'); assert.equal(wrong.counts.results, 1); } finally { wrong.restore(); }
  const old = selectTaskFixture({ withLegacy: false });
  try { assert.equal((await openedWorker(old)).sent.at(-1).message.code, 'unsupported-browser'); assert.equal(old.counts.bitmaps, 1); } finally { old.restore(); }
  const forged = selectTaskFixture();
  try {
    assert.equal((await openedWorker(forged, { ...forged.options(), modelBuffer: new ArrayBuffer(12) })).sent.at(-1).message.code, 'invalid-model'); assert.deepEqual([forged.counts.created, forged.counts.bitmaps], [0, 1]);
    await assert.rejects(executeVisionTask({ ...forged.options(), operation: 'object-select', values: { x: 0.5, y: 0.5 } }), { code: 'invalid-operation' });
  } finally { forged.restore(); }
});
