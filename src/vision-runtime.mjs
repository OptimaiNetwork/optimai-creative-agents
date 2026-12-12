/** Reviewed browser vision orchestration. Images never leave the browser. */
import { validateLocalImageFile } from './browser-runtime.mjs';

export const VISION_LIMITS = Object.freeze({ inputBytes: 20 * 1024 * 1024, dimension: 4096, pixels: 16000000, analysisDimension: 1600, outputBytes: 20 * 1024 * 1024, modelBytes: 8 * 1024 * 1024, selectDimension: 1024, downloadTimeoutMs: 90000, inferenceTimeoutMs: 60000 });
export const VISION_MODELS = Object.freeze({
  'person-cutout': Object.freeze({ id: 'selfie-segmenter-v1', name: 'MediaPipe Selfie Segmenter', bytes: 249537, sha256: '191ac9529ae506ee0beefa6b2c945a172dab9d07d1e802a290a4e4038226658b', url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/1/selfie_segmenter.tflite', task: 'People only · portrait photos · transparent or solid background' }),
  'pose-reference': Object.freeze({ id: 'pose-landmarker-lite-v1', name: 'MediaPipe Pose Landmarker Lite', bytes: 5777746, sha256: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a', url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task', task: 'One person in a still image · 33 pose landmarks' }),
  'face-reference': Object.freeze({ id: 'face-landmarker-v1', name: 'MediaPipe Face Landmarker', bytes: 3758596, sha256: '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff', url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task', task: 'One visible face · 478 landmarks and raw blendshape coefficients' }),
  // Tap to select, for a host's own editor (openObjectSelect). No catalog workspace uses it.
  'object-select': Object.freeze({ id: 'magic-touch-v1', name: 'MediaPipe Interactive Segmenter (MagicTouch)', bytes: 6227884, sha256: 'e24338a717c1b7ad8d159666677ef400babb7f33b8ad60c4d96db4ecf694cd25', url: 'https://storage.googleapis.com/mediapipe-models/interactive_segmenter/magic_touch/float32/1/magic_touch.tflite', task: 'One tapped object in a photo · selection mask, not a cut-out' }),
});
const memory = new Map();
const pendingDownloads = new Map();
const CACHE = 'optimai-vision-models-v1';
export class VisionError extends Error {
  constructor(code, message) { super(message); this.name = 'VisionError'; this.code = code; }
}
function modelFor(operation) {
  if (!Object.hasOwn(VISION_MODELS, operation)) throw new VisionError('invalid-operation', 'Choose a supported browser vision utility.');
  return VISION_MODELS[operation];
}
function aborted(signal) { if (signal?.aborted) throw new DOMException('Vision processing was cancelled.', 'AbortError'); }
// Canonical `stage` (see progress.mjs) next to the legacy `phase`; the worker's `initialize` is the model warming up.
function emit(onProgress, phase, message, progress, bytes) { onProgress?.({ stage: phase === 'initialize' ? 'warmup' : phase, phase, message, ...(progress == null ? {} : { progress }), ...bytes }); }
function cacheKey(model) { return new URL(`/__optimai_vision_models__/${model.id}-${model.sha256}`, globalThis.location?.origin || 'http://localhost').href; }
async function verified(model, buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength !== model.bytes) return false;
  if (!globalThis.crypto?.subtle) throw new VisionError('unsupported-browser', 'This browser needs secure-context Web Crypto to verify model downloads.');
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(digest, n => n.toString(16).padStart(2, '0')).join('') === model.sha256;
}
/** Reads both cached and network responses under the exact pinned byte ceiling. */
async function modelResponseBuffer(model, response, signal) {
  if (Number(response.headers.get('content-length')) > model.bytes || !response.body?.getReader) throw new VisionError('invalid-model', 'The model response does not match its reviewed size or streaming format.');
  const reader = response.body.getReader(), chunks = []; let size = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (true) {
      aborted(signal); const item = await reader.read(); if (item.done) break;
      size += item.value.byteLength;
      if (size > model.bytes || size > VISION_LIMITS.modelBytes) throw new VisionError('invalid-model', 'The model response exceeds its reviewed size.');
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    aborted(signal); return bytes.buffer;
  } finally { signal?.removeEventListener('abort', cancel); try { await reader.cancel(); } catch {} }
}
async function readModel(model, signal) {
  aborted(signal);
  let buffer = memory.get(model.id);
  if (buffer) return buffer.slice(0);
  try {
    const cached = await (await globalThis.caches?.open(CACHE))?.match(cacheKey(model));
    if (cached) {
      if (Number(cached.headers.get('content-length')) > VISION_LIMITS.modelBytes) throw new Error('oversized');
      buffer = await modelResponseBuffer(model, cached, signal);
      aborted(signal);
      if (await verified(model, buffer)) { memory.set(model.id, buffer); return buffer.slice(0); }
      await (await caches.open(CACHE)).delete(cacheKey(model));
    }
  } catch (error) { if (error?.name === 'AbortError') throw error; if (error instanceof VisionError && error.code === 'unsupported-browser') throw error; try { await (await caches.open(CACHE)).delete(cacheKey(model)); } catch {} }
  return null;
}
/** Checks local cache only. This function never starts a network request. */
export async function getVisionModelStatus(operation, { signal } = {}) {
  const model = modelFor(operation);
  const buffer = await readModel(model, signal);
  return { operation, model, ready: Boolean(buffer), storage: buffer ? (globalThis.caches ? 'browser-cache' : 'memory') : null };
}
/** Trusted host setup call: only a pinned official weight URL can be fetched. */
async function downloadVisionModelOnce(operation, { signal, onProgress, fetchImpl = globalThis.fetch } = {}) {
  const model = modelFor(operation);
  aborted(signal);
  const existing = await readModel(model, signal);
  aborted(signal);
  if (existing) { emit(onProgress, 'ready', 'Model is ready in this browser.', 1); return getVisionModelStatus(operation, { signal }); }
  if (typeof fetchImpl !== 'function') throw new VisionError('unsupported-browser', 'This browser cannot download the vision model.');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, VISION_LIMITS.downloadTimeoutMs);
  let reader;
  try {
    emit(onProgress, 'download', `Downloading ${model.name} weights.`, 0, { loaded: 0, total: model.bytes });
    const response = await fetchImpl(model.url, { signal: controller.signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (!response.ok || response.redirected || (response.url && response.url !== model.url)) throw new VisionError('download-failed', 'The official model could not be downloaded. Try again when connected.');
    const declared = Number(response.headers.get('content-length'));
    if (declared > VISION_LIMITS.modelBytes) throw new VisionError('invalid-model', 'The model download is larger than the reviewed limit.');
    if (!response.body?.getReader) throw new VisionError('unsupported-browser', 'Streaming model downloads are required in this browser.');
    reader = response.body.getReader();
    const chunks = []; let size = 0;
    while (true) {
      aborted(controller.signal);
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > model.bytes || size > VISION_LIMITS.modelBytes) throw new VisionError('invalid-model', 'The model download does not match its reviewed size.');
      chunks.push(value); emit(onProgress, 'download', `Downloading ${model.name} weights.`, size / model.bytes, { loaded: size, total: model.bytes });
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    emit(onProgress, 'verify', 'Checking the model checksum.');
    if (!(await verified(model, bytes.buffer))) throw new VisionError('invalid-model', 'The model checksum did not match. No model was stored or executed.');
    aborted(controller.signal);
    memory.set(model.id, bytes.buffer);
    let storage = 'memory';
    try { if (globalThis.caches) { await (await caches.open(CACHE)).put(cacheKey(model), new Response(bytes, { headers: { 'content-type': 'application/octet-stream', 'content-length': String(size) } })); storage = 'browser-cache'; } } catch { /* Private browsing/quota: this tab can still run the verified model. */ }
    emit(onProgress, 'ready', storage === 'memory' ? 'Model is ready for this tab. Browser storage is unavailable.' : 'Model downloaded and ready in this browser.', 1);
    return { operation, model, ready: true, storage };
  } catch (error) {
    if (timedOut) throw new VisionError('timeout', 'The model download timed out. Try again when your connection is faster.');
    if (signal?.aborted) throw new DOMException('Model download was cancelled.', 'AbortError');
    if (error instanceof VisionError) throw error;
    throw new VisionError('download-failed', 'The official model could not be downloaded. Check your connection and try again.');
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); try { await reader?.cancel(); } catch {} }
}
/** One bounded download per pinned model; cancellation only aborts an unused job. */
export async function downloadVisionModel(operation, { signal, onProgress, fetchImpl = globalThis.fetch } = {}) {
  const model = modelFor(operation); aborted(signal);
  const cached = await readModel(model, signal); aborted(signal);
  if (cached) { emit(onProgress, 'ready', 'Model is ready in this browser.', 1); return getVisionModelStatus(operation, { signal }); }
  let entry = pendingDownloads.get(model.id);
  if (!entry) {
    entry = { controller: new AbortController(), waiters: new Set(), settled: false, lastProgress: null };
    pendingDownloads.set(model.id, entry);
    const job = entry;
    const settle = (error, status) => {
      job.settled = true; if (pendingDownloads.get(model.id) === job) pendingDownloads.delete(model.id);
      for (const waiter of job.waiters) { waiter.signal?.removeEventListener('abort', waiter.cancel); error ? waiter.reject(error) : waiter.resolve(status); }
      job.waiters.clear();
    };
    void Promise.resolve().then(() => downloadVisionModelOnce(operation, {
      signal: job.controller.signal, fetchImpl,
      onProgress: progress => { job.lastProgress = progress; for (const waiter of job.waiters) { try { waiter.onProgress?.(progress); } catch {} } },
    })).then(status => settle(null, status), error => settle(error));
  }
  const job = entry;
  return new Promise((resolve, reject) => {
    const waiter = { resolve, reject, signal, onProgress, cancel: null };
    waiter.cancel = () => {
      if (!job.waiters.delete(waiter)) return;
      signal?.removeEventListener('abort', waiter.cancel); reject(new DOMException('Model download was cancelled.', 'AbortError'));
      if (!job.waiters.size && !job.settled) { job.controller.abort(); if (pendingDownloads.get(model.id) === job) pendingDownloads.delete(model.id); }
    };
    job.waiters.add(waiter); signal?.addEventListener('abort', waiter.cancel, { once: true });
    if (signal?.aborted) { waiter.cancel(); return; }
    if (job.lastProgress) { try { onProgress?.(job.lastProgress); } catch {} }
  });
}
/** Returns an owned, verified model buffer for a host's reusable worker.
 * Cache-first. Setting downloadIfMissing:false never contacts a model host.
 */
export async function loadVisionModelBuffer(operation, { signal, onProgress, fetchImpl = globalThis.fetch, downloadIfMissing = true } = {}) {
  const model = modelFor(operation); aborted(signal);
  let buffer = await readModel(model, signal);
  if (!buffer && downloadIfMissing) {
    await downloadVisionModel(operation, { signal, onProgress, fetchImpl });
    buffer = await readModel(model, signal);
  }
  aborted(signal);
  if (!buffer) throw new VisionError('model-missing', 'This model is not cached yet. Download it when you are ready.');
  emit(onProgress, 'ready', 'Verified model is ready in this browser.', 1);
  return buffer;
}
export function getVisionAnalysisSize(width, height) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0) || width > VISION_LIMITS.dimension || height > VISION_LIMITS.dimension || width * height > VISION_LIMITS.pixels) throw new VisionError('image-too-large', 'Use an image up to 4096 pixels per side and 16 million pixels.');
  const scale = Math.min(1, VISION_LIMITS.analysisDimension / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
export function normalizeVisionValues(operation, values = {}) {
  modelFor(operation);
  if (operation === 'object-select') {
    const { x, y } = values ?? {};
    if (![x, y].every(n => typeof n === 'number' && n >= 0 && n <= 1)) throw new VisionError('invalid-options', 'Give the tapped point as x and y between 0 and 1.');
    return { x, y };
  }
  if (operation !== 'person-cutout') return {};
  const background = values.background ?? 'transparent';
  if (background !== 'transparent' && !(typeof background === 'string' && /^#[0-9a-f]{6}$/i.test(background))) throw new VisionError('invalid-options', 'Choose transparent or a six-digit background color.');
  const threshold = Number(values.threshold ?? 0.5), softness = Number(values.softness ?? 0.12);
  if (!Number.isFinite(threshold) || threshold < 0.1 || threshold > 0.9 || !Number.isFinite(softness) || softness < 0.02 || softness > 0.4) throw new VisionError('invalid-options', 'Mask threshold must be 0.1–0.9 and edge softness 0.02–0.4.');
  const edge = values.edge ?? 'refined';
  if (edge !== 'refined' && edge !== 'soft') throw new VisionError('invalid-options', 'Edge must be refined or soft.');
  return { background, threshold, softness, edge };
}
function safeWasmBase(value) {
  const origin = globalThis.location?.origin;
  if (!origin) throw new VisionError('unsupported-browser', 'Vision utilities run in a browser.');
  const url = new URL(value, origin);
  if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new VisionError('invalid-runtime', 'The vision WASM runtime must be hosted on this application’s origin.');
  return url.href.replace(/\/$/, '');
}
async function imageBitmap(file, signal) {
  if (typeof File === 'undefined' || !(file instanceof File)) throw new VisionError('invalid-image', 'Select a local image file.');
  const message = validateLocalImageFile(file); if (message) throw new VisionError('invalid-image', message);
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer()); aborted(signal);
  const png = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
  if (!((file.type === 'image/png' && png) || (file.type === 'image/jpeg' && jpeg) || (file.type === 'image/webp' && webp))) throw new VisionError('invalid-image', 'The image contents do not match PNG, JPEG or WebP.');
  if (typeof createImageBitmap !== 'function' || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new VisionError('unsupported-browser', 'This utility needs a browser with image bitmaps, Web Workers and OffscreenCanvas.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); aborted(signal); getVisionAnalysisSize(bitmap.width, bitmap.height); return bitmap; } catch (error) { bitmap?.close(); if (error instanceof VisionError || error?.name === 'AbortError') throw error; throw new VisionError('invalid-image', 'This image could not be decoded. Try another PNG, JPEG or WebP.'); }
}
/** No model download here: inference uses verified cached weights and a local image only. */
export async function runBrowserVision(operation, file, values = {}, { signal, onProgress, workerFactory, wasmBaseUrl } = {}) {
  const model = modelFor(operation);
  if (operation === 'object-select') throw new VisionError('invalid-operation', 'Tap selection keeps one picture open for many taps: use openObjectSelect.');
  const normalized = normalizeVisionValues(operation, values);
  aborted(signal);
  const wasmBase = safeWasmBase(wasmBaseUrl);
  if (typeof workerFactory !== 'function') throw new VisionError('invalid-runtime', 'Provide a reviewed, bundled vision worker.');
  const modelBuffer = await readModel(model, signal);
  if (!modelBuffer) throw new VisionError('model-missing', 'Download this vision model before running it.');
  emit(onProgress, 'prepare', 'Opening your image locally.');
  let bitmap = await imageBitmap(file, signal), worker;
  const originalSize = { width: bitmap.width, height: bitmap.height };
  try {
    aborted(signal); worker = workerFactory();
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, result) => { if (settled) return; settled = true; clearTimeout(timer); signal?.removeEventListener('abort', cancel); worker.onmessage = null; worker.onerror = null; error ? reject(error) : resolve(result); };
      const cancel = () => finish(new DOMException('Vision processing was cancelled.', 'AbortError'));
      const timer = setTimeout(() => finish(new VisionError('timeout', 'Vision processing took too long. Try a smaller image.')), VISION_LIMITS.inferenceTimeoutMs);
      signal?.addEventListener('abort', cancel, { once: true });
      worker.onerror = () => finish(new VisionError('inference-failed', 'The browser vision worker could not start. Try a current Chrome, Edge or Safari browser.'));
      worker.onmessage = ({ data }) => {
        if (data?.type === 'progress') { emit(onProgress, data.phase, data.message); return; }
        if (data?.type === 'error') { finish(new VisionError(data.code || 'inference-failed', data.message || 'The vision model could not process this image.')); return; }
        if (data?.type !== 'result') return;
        const result = data.result;
        if (!(result?.blob instanceof Blob) || result.blob.type !== 'image/png' || result.blob.size === 0 || result.blob.size > VISION_LIMITS.outputBytes || !Number.isInteger(result.width) || !Number.isInteger(result.height) || result.width < 1 || result.height < 1 || result.width > VISION_LIMITS.analysisDimension || result.height > VISION_LIMITS.analysisDimension || JSON.stringify(result.analysis).length > 200000) { finish(new VisionError('invalid-result', 'The vision model returned an invalid result.')); return; }
        finish(null, { ...result, operation, model: model.id, provider: 'mediapipe', originalSize, filename: `optimai-${operation}.png` });
      };
      if (signal?.aborted) { cancel(); return; }
      try { worker.postMessage({ type: 'run', operation, values: normalized, bitmap, modelBuffer, wasmBaseUrl: wasmBase }, [bitmap, modelBuffer]); bitmap = null; }
      catch { finish(new VisionError('inference-failed', 'The browser could not transfer the image to its vision worker.')); }
    });
  } finally { bitmap?.close(); worker?.terminate(); }
}

const pixelSource = image => ['ImageBitmap', 'ImageData'].some(name => typeof globalThis[name] === 'function' && image instanceof globalThis[name]);
/** An owned copy sized for tap selection. A caller's ImageBitmap or ImageData is never transferred or closed. */
async function selectBitmap(image, signal) {
  const owned = !pixelSource(image);
  let source = owned ? await imageBitmap(image, signal) : image, copy;
  try {
    if (typeof createImageBitmap !== 'function' || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new VisionError('unsupported-browser', 'This utility needs a browser with image bitmaps, Web Workers and OffscreenCanvas.');
    const originalSize = { width: source.width, height: source.height };
    getVisionAnalysisSize(originalSize.width, originalSize.height);
    const scale = Math.min(1, VISION_LIMITS.selectDimension / Math.max(originalSize.width, originalSize.height));
    if (scale === 1 && owned) { copy = source; source = null; }
    else copy = await createImageBitmap(source, { resizeWidth: Math.max(1, Math.round(originalSize.width * scale)), resizeHeight: Math.max(1, Math.round(originalSize.height * scale)), resizeQuality: 'high' });
    aborted(signal);
    return copy;
  } catch (error) { copy?.close?.(); if (error instanceof VisionError || error?.name === 'AbortError') throw error; throw new VisionError('invalid-image', 'This image could not be prepared. Try another PNG, JPEG or WebP.'); } finally { if (owned) source?.close?.(); }
}
/** Tap to select: one picture and its model stay open in one worker, so every tap after the first only runs the model.
 * No model download here. The selection is a confidence mask, never a cut-out. Call dispose() when the picture goes away.
 */
export async function openObjectSelect(image, { signal, onProgress, workerFactory, wasmBaseUrl } = {}) {
  const operation = 'object-select', model = VISION_MODELS[operation];
  aborted(signal);
  const wasmBase = safeWasmBase(wasmBaseUrl);
  if (typeof workerFactory !== 'function') throw new VisionError('invalid-runtime', 'Provide a reviewed, bundled vision worker.');
  const modelBuffer = await readModel(model, signal);
  if (!modelBuffer) throw new VisionError('model-missing', 'Download this vision model before running it.');
  emit(onProgress, 'prepare', 'Opening your image locally.');
  let bitmap = await selectBitmap(image, signal), worker = null, closed = false, sequence = 0;
  const calls = new Map();
  const dispose = () => {
    if (closed) return; closed = true;
    for (const call of [...calls.values()]) call.finish(new DOMException('Vision processing was cancelled.', 'AbortError'));
    try { worker?.postMessage({ type: 'close' }); } catch { /* The worker is terminated next either way. */ }
    if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); }
    bitmap?.close?.(); bitmap = null;
  };
  const request = (message, transfer, expect, callSignal) => new Promise((resolve, reject) => {
    if (closed) { reject(new VisionError('closed', 'This picture is no longer open for selection.')); return; }
    const id = ++sequence, call = {};
    call.finish = (error, data) => { if (!calls.delete(id)) return; clearTimeout(call.timer); callSignal?.removeEventListener('abort', call.cancel); error ? reject(error) : resolve(data); };
    call.cancel = () => call.finish(new DOMException('Vision processing was cancelled.', 'AbortError'));
    // A worker that stops answering cannot be trusted with the next tap either.
    call.timer = setTimeout(() => { call.finish(new VisionError('timeout', 'Vision processing took too long. Try a smaller image.')); dispose(); }, VISION_LIMITS.inferenceTimeoutMs);
    call.expect = expect; calls.set(id, call);
    callSignal?.addEventListener('abort', call.cancel, { once: true });
    if (callSignal?.aborted) { call.cancel(); return; }
    try { worker.postMessage({ ...message, id }, transfer); } catch { call.finish(new VisionError('inference-failed', 'The browser could not reach its vision worker.')); }
  });
  try {
    aborted(signal); worker = workerFactory();
    worker.onerror = () => { for (const call of [...calls.values()]) call.finish(new VisionError('inference-failed', 'The browser vision worker could not start. Try a current Chrome, Edge or Safari browser.')); dispose(); };
    worker.onmessage = ({ data }) => {
      if (data?.type === 'progress') { emit(onProgress, data.phase, data.message); return; }
      // A host worker whose runtime failed to load answers without an id: that fails everything waiting.
      for (const call of data?.type === 'error' && data.id == null ? [...calls.values()] : [calls.get(data?.id)]) {
        if (data.type === 'error') call?.finish(new VisionError(data.code || 'inference-failed', data.message || 'The vision model could not process this image.'));
        else if (data.type === call?.expect) call.finish(null, data);
      }
    };
    const size = VISION_LIMITS.selectDimension, whole = n => Number.isInteger(n) && n >= 1 && n <= size;
    const opening = request({ type: 'open', operation, bitmap, modelBuffer, wasmBaseUrl: wasmBase }, [bitmap, modelBuffer], 'opened', signal);
    if (calls.size) bitmap = null; // Posted: the worker owns and closes it now. (A refused post leaves it for dispose.)
    const opened = await opening;
    if (!whole(opened.width) || !whole(opened.height)) throw new VisionError('invalid-result', 'The vision model returned an invalid result.');
    return {
      dispose,
      async select(point, { signal: tapSignal } = {}) {
        const { x, y } = normalizeVisionValues(operation, point); aborted(tapSignal);
        emit(onProgress, 'analyze', 'Outlining what you tapped.');
        const { result } = await request({ type: 'select', x, y }, [], 'selected', tapSignal);
        if (!(result?.alpha instanceof Uint8Array) || !whole(result.width) || !whole(result.height) || result.alpha.length !== result.width * result.height || !(result.coverage >= 0 && result.coverage <= 1)) throw new VisionError('invalid-result', 'The vision model returned an invalid result.');
        return { width: result.width, height: result.height, alpha: result.alpha, coverage: result.coverage };
      },
    };
  } catch (error) { dispose(); throw error; }
}
