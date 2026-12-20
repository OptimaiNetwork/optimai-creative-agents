import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { canonicalJson, createRunHistory, MEDIA_DIGEST_WINDOW, RUN_HISTORY_VERSION, createRunRecord, decodeRecipeLink, digestInputs, encodeRecipeLink, hashText, loadRunHistory, parseRunRecord, REMIX_LINK_LIMITS, runRecipeValues, RUN_RECORD_LIMITS, RUN_STORAGE_LIMITS, saveRunHistory, verifyRunRecord } from '../src/run-record.mjs';
import { CANVAS_LAB_AGENTS, canvasLabRecipeSettings, canvasLabRecipeValues, canvasLabSettings } from '../src/canvas-lab.mjs';
import { validateRecipeValues } from '../src/index.mjs';

const sha = (...parts) => createHash('sha256').update(Buffer.concat(parts.map(part => Buffer.from(part)))).digest('hex');
const base = { templateId: 'glitch-cut', settings: { ratio: '4:5', amount: 60, effect: 'blocks', seed: 4242 }, sdkVersion: '0.5.0', inputsDigest: `sha256:${'ab'.repeat(32)}` };

test('canonical JSON ignores key order and undefined keys and rejects ambiguous values', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: [1, 'x', null], c: true }, z: undefined }), '{"a":{"c":true,"d":[1,"x",null]},"b":1}');
  assert.equal(canonicalJson({ a: -0 }), '{"a":0}');
  for (const value of [{ a: NaN }, { a: Infinity }, { a: [undefined] }, { a: new Date(0) }, { a: () => 1 }]) assert.throws(() => canonicalJson(value));
  let deep = 1; for (let i = 0; i < 12; i++) deep = { deep };
  assert.throws(() => canonicalJson(deep), /nested/);
});

test('hashText is pinned, 64-bit wide and spreads near-identical strings', () => {
  assert.equal(hashText(''), hashText(''));
  assert.match(hashText('optimai'), /^[a-f0-9]{16}$/);
  assert.deepEqual([hashText(''), hashText('a'), hashText('seed:1'), hashText('Ảnh đẹp 🎞')], ['30c81dfdf2401293', '1bedc25b19569c8e', '9a31081ccee6b142', '74e693ebb9790292']);
  const seen = new Set(Array.from({ length: 20000 }, (_, index) => hashText(`{"seed":${index}}`)));
  assert.equal(seen.size, 20000);
  // Both halves change when one bit of input changes.
  const [a, b] = [hashText('seed:1'), hashText('seed:3')];
  assert.notEqual(a.slice(0, 8), b.slice(0, 8)); assert.notEqual(a.slice(8), b.slice(8));
  assert.throws(() => hashText(42), TypeError);
});

test('a run record has one stable hash for the same run, whatever the key order or display data', () => {
  const record = createRunRecord(base);
  assert.equal(record.version, 1); assert.equal(record.seed, 4242);
  assert.match(record.hash, /^[a-f0-9]{16}$/);
  const shuffled = createRunRecord({ inputsDigest: base.inputsDigest, sdkVersion: '0.5.0', settings: { seed: 4242, effect: 'blocks', amount: 60, ratio: '4:5' }, templateId: 'glitch-cut', createdAt: '2026-10-30T09:00:00.000Z', output: { width: 1200, height: 1500 } });
  assert.equal(shuffled.hash, record.hash);
  assert.deepEqual(shuffled.output, { width: 1200, height: 1500 });
  for (const change of [{ templateId: 'print-shop' }, { settings: { ...base.settings, amount: 61 } }, { seed: 4243 }, { sdkVersion: '0.6.0' }, { inputsDigest: `sha256:${'cd'.repeat(32)}` }, { inputsDigest: null }])
    assert.notEqual(createRunRecord({ ...base, ...change }).hash, record.hash, JSON.stringify(change));
  assert.ok(Object.isFrozen(record) && Object.isFrozen(record.settings));
  const owned = { ...base.settings }; const copy = createRunRecord({ ...base, settings: owned }); owned.amount = 1;
  assert.equal(copy.settings.amount, 60);
  assert.equal(createRunRecord({ templateId: 'image-finish', settings: { preset: 'warm' } }).seed, null);
});

test('a run record refuses settings, seeds, versions and digests it cannot reproduce', () => {
  for (const bad of [{ templateId: 'Glitch Cut' }, { settings: [] }, { settings: { a: NaN } }, { seed: -1 }, { seed: 1.5 }, { sdkVersion: 'latest' }, { inputsDigest: 'md5:abc' }, { createdAt: 'yesterday' }, { settings: { text: 'x'.repeat(RUN_RECORD_LIMITS.settings) } }])
    assert.throws(() => createRunRecord({ ...base, ...bad }), JSON.stringify(bad).slice(0, 60));
});

test('records survive JSON and refuse tampering', () => {
  const record = createRunRecord({ ...base, createdAt: '2026-10-30T09:00:00.000Z' });
  const text = JSON.stringify(record);
  assert.deepEqual(parseRunRecord(text), record);
  assert.ok(verifyRunRecord(JSON.parse(text)));
  const tampered = JSON.parse(text); tampered.settings.amount = 100;
  assert.throws(() => parseRunRecord(tampered), /hash does not match/);
  assert.equal(verifyRunRecord(tampered), false);
  assert.equal(verifyRunRecord({ ...JSON.parse(text), script: 'x' }), false);
  assert.equal(verifyRunRecord({ ...JSON.parse(text), version: 2 }), false);
  assert.equal(verifyRunRecord('not json'), false);
  const { seed, ...missing } = JSON.parse(text); void seed;
  assert.equal(verifyRunRecord(missing), false);
});

test('input digests are SHA-256 over bytes in order, never names, with a 64-bit fallback', async () => {
  const one = new TextEncoder().encode('first image'), two = new Uint8Array([0, 1, 2, 255]);
  const digest = await digestInputs([new Blob([one], { type: 'image/png' }), two.buffer]);
  assert.equal(digest, `sha256:${sha(`2\n${sha(one)}\n${sha(two)}`)}`);
  assert.equal(await digestInputs([new File([one], 'renamed.png'), two]), digest);
  assert.equal(await digestInputs(['first image', two.subarray(0)]), digest);
  assert.notEqual(await digestInputs([two, one]), digest);
  assert.notEqual(await digestInputs([one]), digest);
  const fallback = await digestInputs([one, two], { subtle: null });
  assert.match(fallback, /^h64:[a-f0-9]{16}$/);
  assert.equal(await digestInputs([new Blob([one]), two], { subtle: null }), fallback);
  assert.ok(createRunRecord({ ...base, inputsDigest: fallback }));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(digestInputs([one], { signal: controller.signal }), { name: 'AbortError' });
  await assert.rejects(digestInputs(Array.from({ length: RUN_RECORD_LIMITS.inputs + 1 }, () => one)), RangeError);
  await assert.rejects(digestInputs([{ size: 1 }]), TypeError);
});

test('run settings split into portable recipe values and engine-only extras', () => {
  assert.deepEqual(runRecipeValues('image-finish', { preset: 'noir', intensity: 70, film: 'golden' }), { values: { preset: 'noir', intensity: 70 }, extra: { film: 'golden' } });
  assert.deepEqual(runRecipeValues('image-finish', { preset: 'no such preset' }).extra, { preset: 'no such preset' });
  assert.throws(() => runRecipeValues('nope', {}));
});

test('canvas engine settings map back to the recipe that redraws them', () => {
  for (const [templateId, operation] of Object.entries(CANVAS_LAB_AGENTS)) {
    const live = canvasLabSettings(operation, { ...canvasLabRecipeSettings(templateId), mix: 30, transition: 'push', effect: 'trails', look: 'halftone', seed: 77, ink: 'image', position: 'top' });
    const { values, extra } = canvasLabRecipeValues(templateId, live);
    assert.deepEqual(validateRecipeValues(templateId, values), [], templateId);
    assert.deepEqual({ ...canvasLabRecipeSettings(templateId, values), ...extra }, live, templateId);
  }
  // Engine names go back to the saved recipe names; a style no recipe can name stays an extra.
  assert.equal(canvasLabRecipeValues('transition-lab', { transition: 'push' }).values.transition, 'camera move');
  assert.deepEqual(canvasLabRecipeValues('transition-lab', { transition: 'dissolve', mix: 50 }).extra, { transition: 'dissolve' });
  assert.equal(canvasLabRecipeValues('glitch-cut', { effect: 'echoes', seed: 9 }).values.effect, 'frame echoes');
  assert.equal(canvasLabRecipeValues('print-shop', { look: 'bayer' }).values.look, 'ordered dither');
  assert.deepEqual(canvasLabRecipeValues('poster-lab', canvasLabRecipeSettings('poster-lab')).extra, {});
  assert.throws(() => canvasLabRecipeValues('image-finish', {}));
});

test('run history is newest first, de-duplicated, settles slider drags and releases what it drops', () => {
  let clock = 0;
  const history = createRunHistory({ limit: 3, settleMs: 1000, now: () => clock });
  const run = amount => createRunRecord({ ...base, settings: { ...base.settings, amount } });
  assert.equal(history.add(run(10), 'a').added, true);
  clock = 2000; history.add(run(20), 'b');
  // A drag: each frame within a second replaces the one before.
  clock = 2300; assert.deepEqual(history.add(run(21), 'c').evicted.map(entry => entry.attachment), ['b']);
  clock = 2600; history.add(run(22), 'd');
  assert.deepEqual(history.list().map(entry => entry.attachment), ['d', 'a']);
  // Going back to an earlier run moves it to the front and hands back the duplicate preview.
  clock = 5000; const again = history.add(run(10), 'a2');
  assert.equal(again.added, false); assert.equal(again.entry.attachment, 'a');
  assert.deepEqual(again.evicted.map(entry => entry.attachment), ['a2']);
  // A run right after a restored one never replaces it.
  clock = 5100; history.add(run(30), 'e');
  assert.deepEqual(history.list().map(entry => entry.attachment), ['e', 'a', 'd']);
  history.settle(); clock = 5200;
  const full = history.add(run(31), 'f');
  assert.deepEqual(full.evicted.map(entry => entry.attachment), ['d']);
  assert.deepEqual(history.list().map(entry => entry.attachment), ['f', 'e', 'a']);
  assert.equal(history.size, 3); assert.equal(history.get(run(30).hash).attachment, 'e'); assert.equal(history.get('0'.repeat(16)), null);
  assert.deepEqual(history.clear().map(entry => entry.attachment), ['f', 'e', 'a']); assert.equal(history.size, 0);
  assert.throws(() => history.add({ hash: 'x' }), TypeError);
  for (const options of [{ limit: 0 }, { limit: 101 }, { settleMs: -1 }]) assert.throws(() => createRunHistory(options), RangeError);
});

test('long clips digest by their edges: stable, fast, and still sensitive to the bytes that matter', async () => {
  const size = 3 * 1024 * 1024, bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 9)) & 255;
  // Count what the digest actually reads: only the two 64 KB windows, never the whole clip.
  let read = 0;
  class Counted extends Blob { slice(...args) { const part = super.slice(...args); read += part.size; return part; } async arrayBuffer() { read += this.size; return super.arrayBuffer(); } }
  const clip = new Counted([bytes], { type: 'video/mp4' });
  const digest = await digestInputs([clip]);
  assert.match(digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(read, 2 * MEDIA_DIGEST_WINDOW);
  assert.equal(await digestInputs([new File([bytes], 'renamed.mp4', { type: 'video/mp4' })]), digest);
  // A change in the middle is not seen; a change at either end, the type, the size or the duration is.
  const middle = bytes.slice(); middle[size >> 1] ^= 1;
  assert.equal(await digestInputs([new Blob([middle], { type: 'video/mp4' })]), digest);
  for (const at of [0, MEDIA_DIGEST_WINDOW - 1, size - MEDIA_DIGEST_WINDOW, size - 1]) { const edited = bytes.slice(); edited[at] ^= 1; assert.notEqual(await digestInputs([new Blob([edited], { type: 'video/mp4' })]), digest, `byte ${at}`); }
  assert.notEqual(await digestInputs([new Blob([bytes], { type: 'video/webm' })]), digest);
  assert.notEqual(await digestInputs([new Blob([bytes.subarray(1)], { type: 'video/mp4' })]), digest);
  const timed = await digestInputs([{ media: new Blob([bytes], { type: 'video/mp4' }), duration: 12.5 }]);
  assert.notEqual(timed, digest);
  assert.equal(await digestInputs([{ media: new Blob([bytes], { type: 'video/mp4' }), duration: 12.5004 }]), timed);
  assert.notEqual(await digestInputs([{ media: new Blob([bytes], { type: 'video/mp4' }), duration: 12.6 }]), timed);
  // Audio too; a clipped digest never equals the whole-file digest, and bounded: false reads it all.
  const audio = await digestInputs([new Blob([bytes], { type: 'audio/mpeg' })]);
  const whole = await digestInputs([new Blob([bytes], { type: 'audio/mpeg' })], { bounded: false });
  assert.notEqual(audio, whole); assert.equal(whole, await digestInputs([bytes]));
  assert.equal(await digestInputs([new Blob([bytes], { type: 'audio/mpeg' })], { subtle: null }), await digestInputs([new Blob([bytes], { type: 'audio/mpeg' })], { subtle: null }));
  // Images and small clips keep today's whole-byte digests, and a clip far over the byte cap still digests.
  const small = new Uint8Array(2 * MEDIA_DIGEST_WINDOW).fill(7);
  assert.equal(await digestInputs([new Blob([small], { type: 'audio/wav' })]), await digestInputs([small]));
  assert.equal(await digestInputs([new Blob([bytes], { type: 'image/png' })]), await digestInputs([bytes]));
  const huge = Object.assign(Object.create({ kind: 'blob-like' }), { size: RUN_RECORD_LIMITS.bytes * 2, type: 'video/mp4', arrayBuffer: async () => { throw new Error('read whole'); }, slice: (start, end = RUN_RECORD_LIMITS.bytes * 2) => new Blob([new Uint8Array(Math.min(end, RUN_RECORD_LIMITS.bytes * 2) - start)]) });
  assert.match(await digestInputs([huge]), /^sha256:/);
  await assert.rejects(digestInputs([huge], { bounded: false }), RangeError);
  await assert.rejects(digestInputs([{ media: clip, duration: -1 }]), RangeError);
  await assert.rejects(digestInputs([{ media: 'not a blob' }]), TypeError);
});

test('run history saves to JSON and loads back, re-checking every record', () => {
  const history = createRunHistory({ limit: 3 });
  const run = amount => createRunRecord({ ...base, settings: { ...base.settings, amount }, output: { width: 640, height: 800 } });
  history.add(run(10), { url: 'blob:a', name: 'a.png' }); history.add(run(20), { url: 'blob:b', name: 'b.png' });
  const saved = JSON.parse(JSON.stringify(history));
  assert.equal(saved.version, RUN_HISTORY_VERSION);
  assert.deepEqual(saved.runs.map(entry => entry.record.settings.amount), [20, 10]);
  assert.ok(saved.runs.every(entry => !('attachment' in entry)), 'preview URLs are never saved by default');
  const named = history.toJSON({ attachment: value => value.name });
  assert.deepEqual(named.runs.map(entry => entry.attachment), ['b.png', 'a.png']);
  assert.throws(() => history.toJSON({ attachment: () => 'x'.repeat(RUN_RECORD_LIMITS.output + 1) }), RangeError);
  // Load into a fresh history: same order, same hashes, settled (a new run never replaces a loaded one).
  let clock = 0;
  const loaded = createRunHistory({ limit: 3, settleMs: 1000, now: () => clock });
  loaded.add(run(99), 'old');
  const result = loaded.fromJSON(JSON.stringify(named), { attachment: (name, record) => `${name}#${record.hash.slice(0, 4)}` });
  assert.equal(result.loaded, 2); assert.equal(result.skipped, 0);
  assert.deepEqual(result.evicted.map(entry => entry.attachment), ['old']);
  assert.deepEqual(loaded.list().map(entry => entry.record.hash), history.list().map(entry => entry.record.hash));
  assert.equal(loaded.list()[0].attachment, `b.png#${run(20).hash.slice(0, 4)}`);
  clock = 10; loaded.add(run(30), 'c');
  assert.equal(loaded.size, 3);
  // A changed record, a duplicate or junk is skipped, never trusted; a smaller limit keeps the newest.
  const tampered = structuredClone(saved); tampered.runs[0].record.settings.amount = 21;
  tampered.runs.push(saved.runs[1], { record: 'junk' }, 7);
  const strict = createRunHistory({ limit: 1 });
  assert.deepEqual({ ...strict.fromJSON(tampered), evicted: undefined }, { loaded: 1, skipped: 4, evicted: undefined });
  assert.equal(strict.list()[0].record.hash, run(10).hash);
  assert.throws(() => strict.fromJSON({ version: 2, runs: [] }), /newer/);
  assert.throws(() => strict.fromJSON({ runs: {} }), TypeError);
  assert.throws(() => strict.fromJSON('{'), SyntaxError);
  assert.equal(strict.fromJSON({ version: 1, runs: [] }).loaded, 0); assert.equal(strict.size, 0);
});

// A Web Storage stand-in: `quota` characters in all (like a full sessionStorage), or `blocked` (a private window).
function memoryStorage({ quota = Infinity, blocked = false } = {}) {
  const items = new Map(), writes = [];
  const fail = name => Object.assign(new Error(name), { name });
  return { items, writes,
    getItem(key) { if (blocked) throw fail('SecurityError'); return items.has(key) ? items.get(key) : null; },
    setItem(key, value) { writes.push(value.length); if (blocked) throw fail('SecurityError'); if (value.length > quota) throw fail('QuotaExceededError'); items.set(key, String(value)); },
    removeItem(key) { items.delete(key); },
  };
}

test('a run strip survives a reload through Web Storage, with small thumbnails and never a throw', () => {
  const run = amount => createRunRecord({ ...base, settings: { ...base.settings, amount }, output: { kind: 'snapshot' } });
  const thumb = n => `data:image/jpeg;base64,${'A'.repeat(n)}`;
  const history = createRunHistory({ limit: 8 }), small = new Map();
  for (const amount of [10, 20, 30]) { const record = run(amount); small.set(record.hash, thumb(2000)); history.add(record, `blob:${amount}`); }
  // One run's picture is too large to keep: that run is saved without it, the rest keep theirs.
  small.set(run(20).hash, thumb(RUN_RECORD_LIMITS.output + 10));
  const storage = memoryStorage(), key = 'agents.runs.glitch-cut';
  const saved = saveRunHistory(history, storage, key, { attachment: (_url, record) => small.get(record.hash) });
  assert.deepEqual({ ...saved, chars: saved.chars > 0 }, { saved: 3, trimmed: 0, dropped: 1, chars: true, error: null });
  // "Reload": a new history reads the strip back, newest first, with the same hashes and kept thumbnails only.
  const reloaded = createRunHistory({ limit: 8 });
  const keepPicture = value => { if (typeof value !== 'string' || !value.startsWith('data:image/')) throw new TypeError('no picture'); return value; };
  const back = loadRunHistory(reloaded, storage, key, { attachment: keepPicture });
  assert.deepEqual({ ...back, evicted: back.evicted.length }, { loaded: 2, skipped: 1, evicted: 0, error: null });
  assert.deepEqual(reloaded.list().map(entry => entry.record.settings.amount), [30, 10]);
  assert.equal(reloaded.list()[0].attachment, thumb(2000));
  // Nothing saved under a key leaves the history alone.
  assert.deepEqual(loadRunHistory(reloaded, storage, 'other'), { loaded: 0, skipped: 0, evicted: [], error: null });
  assert.equal(reloaded.size, 2);
  // A budget keeps the newest runs; a full storage halves the list until it fits.
  const tight = saveRunHistory(history, memoryStorage(), key, { attachment: (_url, record) => small.get(record.hash), maxChars: 3000 });
  assert.ok(tight.saved >= 1 && tight.saved < 3 && tight.trimmed === 3 - tight.saved && tight.chars <= 3000, JSON.stringify(tight));
  const full = memoryStorage({ quota: JSON.stringify(history.toJSON()).length - 1 });
  const halved = saveRunHistory(history, full, key);
  assert.equal(halved.saved, 1); assert.equal(halved.error, 'QuotaExceededError'); assert.equal(full.writes.length, 2);
  assert.equal(JSON.parse(full.items.get(key)).runs[0].record.hash, run(30).hash, 'the newest run is the one kept');
  const none = memoryStorage({ quota: 10 }); none.items.set(key, 'stale');
  assert.deepEqual(saveRunHistory(history, none, key), { saved: 0, trimmed: 3, dropped: 0, chars: 0, error: 'QuotaExceededError' });
  assert.equal(none.items.has(key), false, 'a save that cannot fit removes the stale one');
  // A private window refuses storage: both calls report it and never throw.
  const blocked = memoryStorage({ blocked: true });
  assert.equal(saveRunHistory(history, blocked, key).error, 'SecurityError');
  assert.equal(loadRunHistory(createRunHistory(), blocked, key).error, 'SecurityError');
  // An empty strip removes its key; a broken save is removed; a newer save is kept for the newer page.
  const store = memoryStorage(); store.items.set(key, '{"version":1,"runs":[]}');
  assert.equal(saveRunHistory(createRunHistory(), store, key).saved, 0); assert.equal(store.items.has(key), false);
  store.items.set(key, '{broken');
  assert.equal(loadRunHistory(createRunHistory(), store, key).error, 'SyntaxError'); assert.equal(store.items.has(key), false);
  store.items.set(key, '{"version":2,"runs":[]}');
  assert.equal(loadRunHistory(createRunHistory(), store, key).error, 'RangeError'); assert.equal(store.items.has(key), true);
  // Programming mistakes still throw.
  assert.throws(() => saveRunHistory({}, storage, key), TypeError);
  assert.throws(() => saveRunHistory(history, {}, key), TypeError);
  assert.throws(() => saveRunHistory(history, storage, ''), TypeError);
  assert.throws(() => saveRunHistory(history, storage, 'k'.repeat(RUN_STORAGE_LIMITS.key + 1)), TypeError);
  assert.throws(() => saveRunHistory(history, storage, key, { maxChars: 10 }), RangeError);
  assert.throws(() => loadRunHistory(history, { getItem: 1 }, key), TypeError);
});

// Remix links: a token whose payload is plain JSON we can forge, to test the decoder's checks directly.
const plainLink = data => `r1j.${Buffer.from(JSON.stringify(data)).toString('base64url')}`;
const remix = { templateId: 'glitch-cut', values: canvasLabRecipeValues('glitch-cut', base.settings).values };

test('remix links round-trip settings and the run hash, are URL-safe, short and deterministic', async () => {
  const record = createRunRecord({ ...base, settings: canvasLabRecipeSettings('glitch-cut', remix.values) });
  const token = await encodeRecipeLink({ ...remix, hash: record.hash });
  assert.match(token, /^r1[zj]\.[A-Za-z0-9_-]+$/); assert.ok(token.length <= REMIX_LINK_LIMITS.chars);
  assert.equal(encodeURIComponent(token), token, 'nothing to escape in a URL');
  assert.equal(await encodeRecipeLink({ ...remix, hash: record.hash }), token, 'same recipe, same link');
  const link = await decodeRecipeLink(token);
  assert.deepEqual({ ...link, values: { ...link.values }, dropped: [...link.dropped] }, { version: 1, templateId: 'glitch-cut', values: remix.values, hash: record.hash, dropped: [] });
  assert.ok(Object.isFrozen(link) && Object.isFrozen(link.values));
  // Reopening those values gives the same engine settings, so the same images make the same run.
  assert.equal(createRunRecord({ ...base, settings: canvasLabRecipeSettings('glitch-cut', link.values) }).hash, record.hash);
  for (const wrapped of [`https://example.test/agents?recipe=${token}`, `  /agents?tab=templates&recipe=${encodeURIComponent(token)}#x `, `see #recipe=${token}`]) assert.equal((await decodeRecipeLink(wrapped)).hash, record.hash);
  // A manifest works as input, and without CompressionStream (or with compress: false) the plain form still opens.
  const plainToken = await encodeRecipeLink({ recipe: remix }, { compress: false });
  assert.match(plainToken, /^r1j\./); assert.deepEqual({ ...(await decodeRecipeLink(plainToken)).values }, remix.values);
  const long = { templateId: 'select-and-replace', values: { region: 'the sky above the old harbour and the boats', replacement: 'a violet aurora with soft green ribbons over the harbour and the boats' } };
  assert.match(await encodeRecipeLink(long, { includeText: true }), /^r1z\./, 'repetitive text deflates');
});

test('remix links leave free text and pictures out unless asked, and cap their size', async () => {
  const poster = { templateId: 'poster-lab', values: { title: 'Private launch name', color: '#ff3366', format: 'square cover' } };
  const quiet = await decodeRecipeLink(await encodeRecipeLink(poster));
  assert.deepEqual({ ...quiet.values }, { color: '#ff3366', format: 'square cover' });
  const loud = await decodeRecipeLink(await encodeRecipeLink(poster, { includeText: true }));
  assert.equal(loud.values.title, 'Private launch name');
  // Invalid values never get encoded; an oversized recipe is refused instead of truncated.
  await assert.rejects(encodeRecipeLink({ templateId: 'poster-lab', values: { format: 'billboard' } }), TypeError);
  await assert.rejects(encodeRecipeLink({ templateId: 'nope-agent', values: {} }), /reviewed catalog/);
  await assert.rejects(encodeRecipeLink({ ...remix, hash: 'xyz' }), /run record hash/);
  let state = 7; const noise = Array.from({ length: 2000 }, () => String.fromCharCode(48 + ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 16) % 75)).join('');
  await assert.rejects(encodeRecipeLink({ templateId: 'select-and-replace', values: { replacement: noise } }, { includeText: true }), RangeError);
});

test('opening a remix link applies only values that pass recipe validation', async () => {
  const link = await decodeRecipeLink(plainLink({ t: 'glitch-cut', v: { amount: 70, effect: 'not-a-choice', script: '<b>', seed: -3 }, h: 'NOTAHASH', extra: { anything: true } }));
  assert.deepEqual({ ...link.values }, { amount: 70 }); assert.deepEqual([...link.dropped], ['effect', 'script', 'seed', 'hash']); assert.equal(link.hash, null);
  assert.deepEqual(validateRecipeValues(link.templateId, link.values), []);
  assert.deepEqual([...(await decodeRecipeLink(plainLink({ t: 'glitch-cut', v: [1, 2] }))).dropped], ['values']);
  await assert.rejects(decodeRecipeLink(plainLink({ t: 'unknown-agent', v: {} })), /does not have/);
  await assert.rejects(decodeRecipeLink(plainLink([1])), /damaged/);
  await assert.rejects(decodeRecipeLink('r1j.%%%'), /not a remix link/);
  await assert.rejects(decodeRecipeLink('r1j.e30x'), /damaged/);
  await assert.rejects(decodeRecipeLink('r1z.AAAA'), /damaged/);
  await assert.rejects(decodeRecipeLink('https://example.test/agents'), /not a remix link/);
  await assert.rejects(decodeRecipeLink('r2j.e30'), /newer version/);
  await assert.rejects(decodeRecipeLink(42), TypeError);
  // A small link that inflates past the recipe limit stops early instead of filling memory.
  const bomb = Buffer.from(await new Response(new Blob([JSON.stringify({ t: 'glitch-cut', v: {}, pad: ' '.repeat(200_000) })]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
  const token = `r1z.${bomb.toString('base64url')}`; assert.ok(token.length < REMIX_LINK_LIMITS.chars);
  await assert.rejects(decodeRecipeLink(token), RangeError);
});
