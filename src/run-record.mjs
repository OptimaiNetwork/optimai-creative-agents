/**
 * Run records: a small, portable provenance record for one agent result. Original
 * and dependency-free; it runs in Node and the browser.
 *
 * A record names the template, the exact settings the engine ran with, the seed,
 * the SDK version and a digest of the selected inputs, and carries a stable
 * 64-bit `hash` of all five. The hash is computed over canonical JSON (sorted
 * keys, no undefined, −0 as 0), so the same run gives the same hash in every
 * engine and key order never matters. `createdAt` and `output` ride along for
 * display and are deliberately not hashed. Input digests use SHA-256 from Web
 * Crypto where it exists and fall back to the same 64-bit hash elsewhere; file
 * names are never part of a digest, only bytes and their order.
 */
import { getAgentTemplate, validateRecipeValues } from './index.mjs';

export const RUN_RECORD_VERSION = 1;
export const RUN_RECORD_LIMITS = Object.freeze({ settings: 32_768, output: 4096, depth: 8, inputs: 16, bytes: 256 * 1024 * 1024, history: 100 });
const DIGEST = /^(?:sha256:[a-f0-9]{64}|h64:[a-f0-9]{16})$/;
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const SLUG = /^[a-z][a-z0-9-]{1,63}$/;
const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** JSON with sorted keys and no ambiguity: finite numbers only, −0 written as 0, undefined object keys dropped. */
export function canonicalJson(value, depth = 0) {
  if (depth > RUN_RECORD_LIMITS.depth) throw new RangeError('Run settings are nested too deeply.');
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new RangeError('Run settings must use finite numbers.'); return JSON.stringify(value === 0 ? 0 : value); }
  if (Array.isArray(value)) return `[${value.map(item => { if (item === undefined) throw new TypeError('Run settings cannot hold undefined in a list.'); return canonicalJson(item, depth + 1); }).join(',')}]`;
  if (!plain(value)) throw new TypeError('Run settings must be plain JSON data.');
  return `{${Object.keys(value).filter(key => value[key] !== undefined).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key], depth + 1)}`).join(',')}}`;
}

// Two independent 32-bit multiply–xor lanes with a murmur-style finaliser: 16 hex characters.
function hashBytes(bytes, state = [0x811c9dc5, 0x6b43a9b5]) {
  let [a, b] = state;
  for (let i = 0; i < bytes.length; i++) { a = Math.imul(a ^ bytes[i], 0x01000193); b = Math.imul(b ^ bytes[i], 0x5bd1e995); b ^= b >>> 15; }
  return [a, b];
}
function finish([a, b], length) {
  a ^= length; b ^= Math.imul(length, 0x9e3779b1);
  for (let round = 0; round < 2; round++) {
    a = Math.imul(a ^ (a >>> 16), 0x85ebca6b) ^ b; a = Math.imul(a ^ (a >>> 13), 0xc2b2ae35); a ^= a >>> 16;
    b = Math.imul(b ^ (b >>> 16), 0xcc9e2d51) ^ a; b = Math.imul(b ^ (b >>> 13), 0x1b873593); b ^= b >>> 16;
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}
const encoder = new TextEncoder();
/** A stable 64-bit hash of a string's UTF-8 bytes, as 16 lowercase hex characters. Not a security hash. */
export function hashText(text) {
  if (typeof text !== 'string') throw new TypeError('hashText expects a string.');
  const bytes = encoder.encode(text);
  return finish(hashBytes(bytes), bytes.length);
}

const abort = signal => { if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError'); };
async function bytesOf(input) {
  if (typeof input === 'string') return encoder.encode(input);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (isBlob(input)) return new Uint8Array(await input.arrayBuffer());
  throw new TypeError('Digest Blob, File, ArrayBuffer, typed array or string inputs.');
}
const isBlob = input => Boolean(input && typeof input.arrayBuffer === 'function' && typeof input.size === 'number');
const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');
/** Audio and video above two windows are digested by type, size, duration and their first and last 64 KB. */
export const MEDIA_DIGEST_WINDOW = 64 * 1024;
const MEDIA = /^(?:audio|video)\//i;
// `{ media: blob, duration }` names a clip's length in seconds; a bare Blob is read as a clip by its type.
function mediaOf(input, bounded) {
  const wrapped = plain(input) && isBlob(input.media);
  if (plain(input) && !wrapped) throw new TypeError('A media input is { media: Blob, duration? }.');
  const blob = wrapped ? input.media : input, duration = wrapped ? input.duration ?? null : null;
  if (duration !== null && (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 0)) throw new RangeError('duration must be zero or more seconds.');
  if (!isBlob(blob)) return { blob, window: false };
  const window = bounded && (wrapped || MEDIA.test(blob.type || '')) && blob.size > 2 * MEDIA_DIGEST_WINDOW && typeof blob.slice === 'function';
  return { blob, window, duration };
}
// The header keeps a clipped digest apart from a whole-file digest of the same bytes.
async function mediaBytes({ blob, duration }) {
  const head = new Uint8Array(await blob.slice(0, MEDIA_DIGEST_WINDOW).arrayBuffer());
  const tail = new Uint8Array(await blob.slice(blob.size - MEDIA_DIGEST_WINDOW).arrayBuffer());
  const header = encoder.encode(`media:1\n${String(blob.type || '').toLowerCase().slice(0, 100)}\n${blob.size}\n${duration === null ? '-' : Math.round(duration * 1000)}\n`);
  const bytes = new Uint8Array(header.length + head.length + tail.length);
  bytes.set(header); bytes.set(head, header.length); bytes.set(tail, header.length + head.length);
  return bytes;
}
/**
 * A digest of the selected inputs, in order: `sha256:<64 hex>` with Web Crypto, otherwise `h64:<16 hex>`.
 * Only bytes count, so a renamed file keeps its digest and swapping two inputs changes it. Audio and video
 * larger than 128 KB (or any `{ media, duration }` input) read only their type, size, duration and first and
 * last 64 KB, so long clips digest at once and stay stable; `bounded: false` reads every byte.
 */
export async function digestInputs(inputs, { signal, subtle = globalThis.crypto?.subtle, bounded = true } = {}) {
  const list = (Array.isArray(inputs) ? inputs : [inputs]).map(input => mediaOf(input, bounded !== false));
  if (list.length > RUN_RECORD_LIMITS.inputs) throw new RangeError(`Digest at most ${RUN_RECORD_LIMITS.inputs} inputs.`);
  const total = list.reduce((sum, { blob, window }) => sum + (window ? 2 * MEDIA_DIGEST_WINDOW : typeof blob?.size === 'number' ? blob.size : blob?.byteLength ?? blob?.length ?? 0), 0);
  if (total > RUN_RECORD_LIMITS.bytes) throw new RangeError('Inputs are too large to digest.');
  const parts = [];
  for (const item of list) {
    abort(signal);
    const bytes = item.window ? await mediaBytes(item) : await bytesOf(item.blob);
    parts.push(subtle ? hex(await subtle.digest('SHA-256', bytes)) : finish(hashBytes(bytes), bytes.length));
  }
  abort(signal);
  // Each input's own digest and length, so a boundary between two inputs can never be moved.
  const joined = encoder.encode(`${list.length}\n${parts.join('\n')}`);
  return subtle ? `sha256:${hex(await subtle.digest('SHA-256', joined))}` : `h64:${finish(hashBytes(joined), joined.length)}`;
}

const hashed = record => hashText(canonicalJson({ v: RUN_RECORD_VERSION, templateId: record.templateId, settings: record.settings, seed: record.seed, sdkVersion: record.sdkVersion, inputsDigest: record.inputsDigest }));
const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
function bounded(value, name, limit) {
  if (!plain(value)) throw new TypeError(`${name} must be a plain object.`);
  const json = canonicalJson(value);
  if (json.length > limit) throw new RangeError(`${name} must stay under ${limit} characters of JSON.`);
  return JSON.parse(json);
}
/**
 * One run, as a frozen record with a stable `hash`. `seed` defaults to a whole-number `settings.seed`;
 * `createdAt` (ISO time) and `output` (plain JSON, such as size and filename) are kept but not hashed.
 */
export function createRunRecord({ templateId, settings = {}, sdkVersion = null, seed, inputsDigest = null, createdAt, output } = {}) {
  if (typeof templateId !== 'string' || !SLUG.test(templateId)) throw new TypeError('templateId must be a lowercase template slug.');
  const owned = bounded(settings, 'settings', RUN_RECORD_LIMITS.settings);
  const chosen = seed ?? (Number.isInteger(owned.seed) && owned.seed >= 0 ? owned.seed : null);
  if (chosen !== null && (!Number.isInteger(chosen) || chosen < 0 || chosen > 0xffffffff)) throw new RangeError('seed must be a whole number from 0 to 4294967295.');
  if (sdkVersion !== null && (typeof sdkVersion !== 'string' || !SEMVER.test(sdkVersion))) throw new TypeError('sdkVersion must be a semantic version such as 0.5.0.');
  if (inputsDigest !== null && (typeof inputsDigest !== 'string' || !DIGEST.test(inputsDigest))) throw new TypeError('inputsDigest must come from digestInputs.');
  if (createdAt !== undefined && (typeof createdAt !== 'string' || createdAt.length > 40 || Number.isNaN(Date.parse(createdAt)))) throw new TypeError('createdAt must be an ISO date string.');
  const record = { version: RUN_RECORD_VERSION, hash: '', templateId, settings: owned, seed: chosen, sdkVersion, inputsDigest };
  record.hash = hashed(record);
  if (createdAt !== undefined) record.createdAt = createdAt;
  if (output !== undefined) record.output = bounded(output, 'output', RUN_RECORD_LIMITS.output);
  return freeze(record);
}

const KEYS = ['version', 'hash', 'templateId', 'settings', 'seed', 'sdkVersion', 'inputsDigest'];
/** Read a stored or shared record (object or JSON text); throws when it is malformed or its hash does not match. */
export function parseRunRecord(value) {
  const data = typeof value === 'string' ? (value.length > RUN_RECORD_LIMITS.settings * 2 ? null : JSON.parse(value)) : value;
  if (!plain(data)) throw new TypeError('A run record is a JSON object.');
  const extra = Object.keys(data).filter(key => !KEYS.includes(key) && key !== 'createdAt' && key !== 'output');
  if (extra.length || KEYS.some(key => !Object.hasOwn(data, key))) throw new TypeError(`A run record has exactly ${KEYS.join(', ')} (plus optional createdAt and output).`);
  if (data.version !== RUN_RECORD_VERSION) throw new RangeError(`Supported run record version is ${RUN_RECORD_VERSION}.`);
  const record = createRunRecord(data);
  if (record.hash !== data.hash) throw new Error('This run record was changed after it was made: its hash does not match.');
  return record;
}
/** True when a record is well formed and its hash matches its contents. */
export function verifyRunRecord(value) {
  try { parseRunRecord(value); return true; } catch { return false; }
}

/**
 * Split run settings into portable recipe `values` (fields the template's v1 recipe accepts, each validated)
 * and `extra` engine-only settings that a recipe cannot hold yet.
 */
export function runRecipeValues(templateId, settings = {}) {
  const template = getAgentTemplate(templateId);
  if (!template) throw new Error('Choose a reviewed catalog template.');
  if (!plain(settings)) throw new TypeError('settings must be a plain object.');
  const values = {}, extra = {};
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) continue;
    if (template.fields.some(field => field.id === key) && !validateRecipeValues(templateId, { [key]: value }).length) values[key] = value;
    else extra[key] = value;
  }
  return { values, extra };
}

/**
 * A newest-first, de-duplicated run list for a workspace. `attachment` is anything the host keeps per run
 * (a preview URL, say); every `evicted` entry is one the host should release. With `settleMs`, a run that
 * replaces one made moments earlier takes its place, so dragging a slider leaves one entry, not twenty.
 */
export function createRunHistory({ limit = 12, settleMs = 0, now = () => Date.now() } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > RUN_RECORD_LIMITS.history) throw new RangeError(`limit must be a whole number from 1 to ${RUN_RECORD_LIMITS.history}.`);
  if (!Number.isFinite(settleMs) || settleMs < 0) throw new RangeError('settleMs must be zero or more.');
  let entries = [];
  const view = entry => Object.freeze({ record: entry.record, attachment: entry.attachment, at: entry.at });
  return {
    add(record, attachment) {
      if (typeof record?.hash !== 'string' || !/^[a-f0-9]{16}$/.test(record.hash)) throw new TypeError('Add a record from createRunRecord.');
      const at = now(), found = entries.findIndex(entry => entry.record.hash === record.hash);
      if (found >= 0) {
        const [entry] = entries.splice(found, 1); entry.settled = true; entries.unshift(entry);
        return { entry: view(entry), added: false, evicted: attachment === entry.attachment ? [] : [Object.freeze({ record, attachment, at })] };
      }
      const evicted = [];
      const head = entries[0];
      if (head && !head.settled && settleMs > 0 && at - head.at < settleMs) evicted.push(view(entries.shift()));
      else if (head) head.settled = true;
      const entry = { record, attachment, at, settled: false };
      entries.unshift(entry);
      evicted.push(...entries.splice(limit).map(view));
      return { entry: view(entry), added: true, evicted };
    },
    /** Keep the newest run even if another arrives within `settleMs` (after an export, say). */
    settle() { if (entries[0]) entries[0].settled = true; },
    get(hash) { const entry = entries.find(item => item.record.hash === hash); return entry ? view(entry) : null; },
    list() { return entries.map(view); },
    get size() { return entries.length; },
    clear() { const removed = entries.map(view); entries = []; return removed; },
    /**
     * Plain JSON for storage, newest first: records and times, never attachments (preview URLs die with the page).
     * `attachment` may turn one into small JSON worth keeping, such as a file name.
     */
    toJSON({ attachment } = {}) {
      return { version: RUN_HISTORY_VERSION, runs: entries.map(entry => {
        const kept = typeof attachment === 'function' ? attachment(entry.attachment, entry.record) : undefined;
        return kept === undefined ? { record: entry.record, at: entry.at } : { record: entry.record, at: entry.at, attachment: bounded({ kept }, 'attachment', RUN_RECORD_LIMITS.output).kept };
      }) };
    },
    /**
     * Replace the list with saved runs (the object or its JSON text). Every record is re-checked and a changed or
     * malformed one is skipped, not trusted; `attachment` rebuilds a host value from the saved one. Returns the
     * runs it replaced as `evicted`, so the host can release their attachments.
     */
    fromJSON(value, { attachment } = {}) {
      const data = typeof value === 'string' ? (value.length > RUN_HISTORY_CHARS ? null : JSON.parse(value)) : value;
      if (!plain(data) || !Array.isArray(data.runs)) throw new TypeError('Saved run history is { version, runs }.');
      if (data.version !== RUN_HISTORY_VERSION) throw new RangeError(Number(data.version) > RUN_HISTORY_VERSION ? 'This run history was saved by a newer version.' : `Supported run history version is ${RUN_HISTORY_VERSION}.`);
      const next = [], seen = new Set(); let skipped = 0;
      for (const run of data.runs.slice(0, RUN_RECORD_LIMITS.history)) {
        try {
          if (!plain(run)) throw new TypeError('run');
          const record = parseRunRecord(run.record);
          if (seen.has(record.hash)) { skipped++; continue; }
          const at = Number.isFinite(run.at) ? run.at : 0;
          seen.add(record.hash);
          next.push({ record, attachment: typeof attachment === 'function' ? attachment(run.attachment, record) : run.attachment, at, settled: true });
        } catch { skipped++; }
      }
      skipped += Math.max(0, data.runs.length - RUN_RECORD_LIMITS.history) + Math.max(0, next.length - limit);
      const evicted = entries.map(view);
      entries = next.slice(0, limit);
      return { loaded: entries.length, skipped, evicted };
    },
  };
}
export const RUN_HISTORY_VERSION = 1;
const RUN_HISTORY_CHARS = RUN_RECORD_LIMITS.history * (RUN_RECORD_LIMITS.settings + RUN_RECORD_LIMITS.output * 2 + 512);

/*
 * Keeping a strip across a reload: Web Storage (sessionStorage, localStorage or anything with getItem/setItem)
 * is small, may be full, and may throw in a private window. Saving trims the oldest runs to `maxChars`, then
 * halves the list on every refused write, so it never throws for storage; a value too large to keep is left
 * out run by run instead of failing the save.
 */
export const RUN_STORAGE_LIMITS = Object.freeze({ chars: 256 * 1024, maxChars: 4 * 1024 * 1024, key: 200 });
function storageArgs(history, storage, key, write) {
  if (typeof history?.toJSON !== 'function' || typeof history.fromJSON !== 'function') throw new TypeError('Pass a history from createRunHistory.');
  if (typeof storage?.getItem !== 'function' || (write && typeof storage.setItem !== 'function')) throw new TypeError('storage needs getItem and setItem, like sessionStorage.');
  if (typeof key !== 'string' || !key || key.length > RUN_STORAGE_LIMITS.key) throw new TypeError(`key must be 1–${RUN_STORAGE_LIMITS.key} characters.`);
}
const storageError = reason => (reason && typeof reason.name === 'string' && reason.name) || 'Error';
const forget = (storage, key) => { try { storage.removeItem?.(key); } catch { /* A storage that cannot forget keeps the old save; the next save replaces it. */ } };

/** Save `history` under `key`, newest runs first. Returns what fit; never throws for a full or blocked storage. */
export function saveRunHistory(history, storage, key, { attachment, maxChars = RUN_STORAGE_LIMITS.chars } = {}) {
  storageArgs(history, storage, key, true);
  if (!Number.isInteger(maxChars) || maxChars < 1024 || maxChars > RUN_STORAGE_LIMITS.maxChars) throw new RangeError(`maxChars must be a whole number from 1024 to ${RUN_STORAGE_LIMITS.maxChars}.`);
  let dropped = 0;
  const keep = typeof attachment !== 'function' ? undefined : (value, record) => {
    try { const kept = attachment(value, record); if (kept !== undefined) bounded({ kept }, 'attachment', RUN_RECORD_LIMITS.output); return kept; }
    catch { dropped++; return undefined; }
  };
  const data = history.toJSON({ attachment: keep }), total = data.runs.length;
  if (!total) { forget(storage, key); return { saved: 0, trimmed: 0, dropped, chars: 0, error: null }; }
  let text = JSON.stringify(data);
  while (text.length > maxChars && data.runs.length) { data.runs.pop(); text = JSON.stringify(data); }
  let error = null;
  while (data.runs.length) {
    try { storage.setItem(key, text); return { saved: data.runs.length, trimmed: total - data.runs.length, dropped, chars: text.length, error }; }
    catch (reason) { error = storageError(reason); data.runs.length = Math.floor(data.runs.length / 2); text = JSON.stringify(data); }
  }
  forget(storage, key);
  return { saved: 0, trimmed: total, dropped, chars: 0, error: error ?? 'TooLarge' };
}

/**
 * Load a saved strip into `history` (see `fromJSON`). Nothing saved leaves `history` as it is. A broken save is
 * removed; one written by a newer SDK is kept for that page and reported as `error: 'RangeError'`.
 */
export function loadRunHistory(history, storage, key, { attachment } = {}) {
  storageArgs(history, storage, key, false);
  const none = error => ({ loaded: 0, skipped: 0, evicted: [], error });
  let text;
  try { text = storage.getItem(key); } catch (reason) { return none(storageError(reason)); }
  if (text === null || text === undefined) return none(null);
  try { return { ...history.fromJSON(String(text), { attachment }), error: null }; }
  catch (reason) { if (!(reason instanceof RangeError)) forget(storage, key); return none(storageError(reason)); }
}

/*
 * Remix links: a recipe's settings as a short, URL-safe string, so a creator can share a look without a file.
 * `r1z.<base64url>` is deflate-raw (the built-in CompressionStream) and `r1j.<base64url>` is plain UTF-8 JSON;
 * the shorter one wins, and both decode everywhere DecompressionStream exists. Pictures never travel; free-text
 * settings (titles, subjects, materials) travel only with `includeText: true`. The run-record hash rides along
 * so the opened result can say whether it is the very same run.
 */
export const REMIX_LINK_VERSION = 1;
export const REMIX_LINK_LIMITS = Object.freeze({ chars: 2048, json: 8192 });
const HEX_KEYS = ['background', 'color', 'paper'];
const LINK = /^r(\d{1,3})([zj])\.([A-Za-z0-9_-]+)$/;
const HASH = /^[a-f0-9]{16}$/;
// Settings a person writes (title, subject, material…); hex colours and choices are not free text.
const isFreeTextField = field => field?.type === 'textarea' || (field?.type === 'text' && !HEX_KEYS.includes(field.id));
const base64url = bytes => { let binary = ''; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unbase64url = text => { const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(binary, char => char.charCodeAt(0)); };
// Pipe bytes through a (de)compression stream, stopping as soon as the output passes `limit`.
async function pipe(bytes, stream, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader(), chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel().catch(() => {}); throw new RangeError('This remix link holds more than a recipe can.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
const recipeOf = input => plain(input?.recipe) ? input.recipe : input;

/**
 * Encode `{ templateId, values, hash? }` (or a manifest) as a remix link token. Values must pass the template's
 * recipe validation; free-text values are left out unless `includeText` is true. Throws a RangeError above 2048 characters.
 */
export async function encodeRecipeLink(input, { includeText = false, hash = input?.hash ?? null, compress = true } = {}) {
  const recipe = recipeOf(input);
  const template = getAgentTemplate(recipe?.templateId);
  if (!template) throw new Error('Choose a reviewed catalog template.');
  const values = recipe.values ?? {};
  if (!plain(values)) throw new TypeError('values must be a plain object.');
  const errors = validateRecipeValues(template.id, values);
  if (errors.length) throw new TypeError(errors.join('\n'));
  if (hash !== null && (typeof hash !== 'string' || !HASH.test(hash))) throw new TypeError('hash must be a run record hash.');
  const kept = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== undefined && (includeText || !isFreeTextField(template.fields.find(field => field.id === key)))));
  const json = encoder.encode(canonicalJson(hash ? { t: template.id, v: kept, h: hash } : { t: template.id, v: kept }));
  let token = `r${REMIX_LINK_VERSION}j.${base64url(json)}`;
  if (compress && typeof CompressionStream === 'function') {
    try { const packed = `r${REMIX_LINK_VERSION}z.${base64url(await pipe(json, new CompressionStream('deflate-raw'), REMIX_LINK_LIMITS.json))}`; if (packed.length < token.length) token = packed; }
    catch { /* This engine can't deflate raw; plain base64url still opens everywhere. */ }
  }
  if (token.length > REMIX_LINK_LIMITS.chars) throw new RangeError(`This recipe needs more than ${REMIX_LINK_LIMITS.chars} characters. Leave long text out or share a manifest.`);
  return token;
}

/** Find the token in a pasted link, a `?recipe=` query or the bare token. */
const tokenOf = text => {
  const trimmed = text.trim();
  const query = /[?&#]recipe=([^&#\s]+)/.exec(trimmed)?.[1];
  try { return query ? decodeURIComponent(query) : trimmed; } catch { return trimmed; }
};

/**
 * Read a remix link, a URL holding `?recipe=` or the bare token. Every value passes the template's recipe
 * validation; unknown or invalid settings are dropped and named in `dropped`, never applied.
 */
export async function decodeRecipeLink(text) {
  if (typeof text !== 'string' || text.length > REMIX_LINK_LIMITS.chars * 4) throw new TypeError('A remix link is a short string.');
  const match = LINK.exec(tokenOf(text));
  if (!match || match[3].length > REMIX_LINK_LIMITS.chars) throw new TypeError('This is not a remix link.');
  if (Number(match[1]) !== REMIX_LINK_VERSION) throw new RangeError(Number(match[1]) > REMIX_LINK_VERSION ? 'This remix link was made by a newer version. Update to open it.' : 'This remix link version is not supported.');
  let data;
  try {
    let bytes = unbase64url(match[3]);
    if (match[2] === 'z') {
      if (typeof DecompressionStream !== 'function') throw new Error('This browser cannot open compressed remix links.');
      bytes = await pipe(bytes, new DecompressionStream('deflate-raw'), REMIX_LINK_LIMITS.json);
    } else if (bytes.length > REMIX_LINK_LIMITS.json) throw new RangeError('This remix link holds more than a recipe can.');
    data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch (error) {
    if (error instanceof RangeError || /browser cannot/.test(error?.message)) throw error;
    throw new TypeError('This remix link is damaged. Ask for a fresh copy.');
  }
  if (!plain(data)) throw new TypeError('This remix link is damaged. Ask for a fresh copy.');
  const template = typeof data.t === 'string' && SLUG.test(data.t) ? getAgentTemplate(data.t) : null;
  if (!template) throw new Error('This remix link names an agent this version does not have.');
  const values = {}, dropped = [];
  for (const [key, value] of Object.entries(plain(data.v) ? data.v : {})) {
    if (template.fields.some(field => field.id === key) && !validateRecipeValues(template.id, { [key]: value }).length) values[key] = value;
    else dropped.push(key);
  }
  if (data.v !== undefined && !plain(data.v)) dropped.push('values');
  const hash = typeof data.h === 'string' && HASH.test(data.h) ? data.h : null;
  if (data.h !== undefined && !hash) dropped.push('hash');
  return Object.freeze({ version: REMIX_LINK_VERSION, templateId: template.id, values: Object.freeze(values), hash, dropped: Object.freeze(dropped.slice(0, 32)) });
}
