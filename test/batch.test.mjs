import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AGENT_CATALOG } from '../src/index.mjs';
import { canvasLabRecipeSettings } from '../src/canvas-lab.mjs';
import { createRunRecord, digestInputs, parseRunRecord } from '../src/run-record.mjs';
import { describeProgress } from '../src/progress.mjs';
import { BATCH_LIMITS, batchOperation, batchRecipe, createBatchZip, runRecipeBatch } from '../src/batch.mjs';
import { ZIP_LIMITS, crc32, createStoreZip, storeZipBytes, zipNameProblem } from '../src/zip.mjs';

/** An independent reader: follows the central directory and checks every local header and CRC with zlib. */
function readZip(bytes) {
  const archive = Buffer.from(bytes), end = archive.length - 22;
  assert.equal(archive.readUInt32LE(end), 0x06054b50);
  const count = archive.readUInt16LE(end + 10), size = archive.readUInt32LE(end + 12), start = archive.readUInt32LE(end + 16);
  assert.equal(start + size, end);
  const entries = []; let cursor = start;
  for (let i = 0; i < count; i++) {
    assert.equal(archive.readUInt32LE(cursor), 0x02014b50);
    assert.equal(archive.readUInt16LE(cursor + 8), 0x800);
    assert.equal(archive.readUInt16LE(cursor + 10), 0, 'stored');
    const crc = archive.readUInt32LE(cursor + 16), length = archive.readUInt32LE(cursor + 20), nameLength = archive.readUInt16LE(cursor + 28), offset = archive.readUInt32LE(cursor + 42);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    assert.equal(archive.readUInt32LE(offset), 0x04034b50);
    assert.equal(archive.subarray(offset + 30, offset + 30 + archive.readUInt16LE(offset + 26)).toString('utf8'), name);
    assert.equal(archive.readUInt32LE(offset + 14), crc);
    const data = archive.subarray(offset + 30 + nameLength, offset + 30 + nameLength + length);
    assert.equal(zlib.crc32(data), crc);
    entries.push({ name, data, time: archive.readUInt16LE(cursor + 12), day: archive.readUInt16LE(cursor + 14) });
    cursor += 46 + nameLength;
  }
  return entries;
}

test('CRC-32 matches the standard check vector, zlib and continues across chunks', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
  const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 131) & 255);
  assert.equal(crc32(bytes), zlib.crc32(bytes));
  assert.equal(crc32(bytes.subarray(1234), crc32(bytes.subarray(0, 1234))), crc32(bytes));
  assert.throws(() => crc32('text'), TypeError);
});

test('store-only ZIPs keep exact bytes, Unicode names and give the same bytes for the same entries', async () => {
  const entries = [{ name: 'notes/漫画.txt', data: 'Original — 漫画\n' }, { name: 'raw.bin', data: new Uint8Array([0, 255, 1, 128]) }, { name: 'empty', data: new ArrayBuffer(0) }];
  const bytes = storeZipBytes(entries), read = readZip(bytes);
  assert.deepEqual(read.map(entry => entry.name), entries.map(entry => entry.name));
  assert.equal(read[0].data.toString('utf8'), 'Original — 漫画\n');
  assert.deepEqual([...read[1].data], [0, 255, 1, 128]);
  assert.equal(read[0].day, 0x21, 'default time is 1980-01-01');
  assert.deepEqual(storeZipBytes(entries), bytes);
  // A Blob archive is byte-identical to the in-memory one.
  const blob = await createStoreZip([{ ...entries[0], data: new Blob([entries[0].data]) }, entries[1], entries[2]]);
  assert.equal(blob.type, 'application/zip');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);
  const dated = readZip(storeZipBytes(entries.slice(0, 1), { date: new Date(2026, 11, 16, 9, 30, 10) }))[0];
  assert.equal(dated.day, ((2026 - 1980) << 9) | (12 << 5) | 16);
  assert.equal(dated.time, (9 << 11) | (30 << 5) | 5);
  // The system unzip (where present) accepts the archive.
  if (existsSync('/usr/bin/unzip')) {
    const folder = mkdtempSync(path.join(tmpdir(), 'optimai-zip-'));
    try { writeFileSync(path.join(folder, 'a.zip'), bytes); assert.match(execFileSync('/usr/bin/unzip', ['-t', path.join(folder, 'a.zip')]).toString(), /No errors detected/); }
    finally { rmSync(folder, { recursive: true, force: true }); }
  }
});

test('ZIP names cannot leave the folder, collide or break the limits', async () => {
  for (const name of ['', '/abs.png', '../up.png', 'a/../b.png', 'a//b.png', 'back\\slash.png', 'c:drive.png', 'trailing.', ' space.png', 'nul\u0000.png', 'x'.repeat(513)]) assert.ok(zipNameProblem(name), name);
  for (const name of ['a.png', 'folder/b-2.png', '.hidden', 'Ünïcode/漫画.png']) assert.equal(zipNameProblem(name), null, name);
  assert.throws(() => storeZipBytes([{ name: '../x', data: '' }]), /relative path/);
  assert.throws(() => storeZipBytes([{ name: 'A.png', data: '' }, { name: 'a.png', data: '' }]), /twice/);
  assert.throws(() => storeZipBytes([{ name: 'a', data: 42 }]), /Blob, ArrayBuffer/);
  assert.throws(() => storeZipBytes([{ name: 'a', data: new Blob(['x']) }]), /createStoreZip/);
  assert.throws(() => storeZipBytes(Array.from({ length: ZIP_LIMITS.entries + 1 }, (_, i) => ({ name: `${i}`, data: '' }))), RangeError);
  assert.throws(() => storeZipBytes([{ name: 'a', data: '' }], { date: new Date(1970, 0, 1) }), RangeError);
  await assert.rejects(createStoreZip([{ name: 'big.bin', data: { size: ZIP_LIMITS.bytes, arrayBuffer() {} } }]), /2 GiB/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(createStoreZip([{ name: 'a', data: 'x' }], { signal: controller.signal }), { name: 'AbortError' });
});

test('only templates made from one picture can run as a batch', () => {
  const batchable = AGENT_CATALOG.filter(template => batchOperation(template.id)).map(template => template.id).sort();
  assert.deepEqual(batchable, ['glitch-cut', 'image-finish', 'letter-pose', 'mockup-maker', 'palette-pull', 'poster-lab', 'print-shop']);
  assert.equal(batchOperation('image-finish').kind, 'local');
  assert.equal(batchOperation('print-shop').operation, 'print');
  for (const id of ['pixel-layout', 'transition-lab', 'vertical-reframe', 'nope']) assert.equal(batchOperation(id), null, id);
  assert.throws(() => batchRecipe({ templateId: 'transition-lab' }), /one picture at a time/);
  assert.throws(() => batchRecipe({ templateId: 'nope' }), /reviewed catalog/);
});

test('a batch recipe takes portable values, engine settings or a v1 manifest', () => {
  const values = { effect: 'colour trails', seed: 7 };
  assert.deepEqual(batchRecipe({ templateId: 'glitch-cut', values }).settings, canvasLabRecipeSettings('glitch-cut', values));
  assert.deepEqual(batchRecipe({ recipe: { templateId: 'glitch-cut', values, brief: '' } }).settings, canvasLabRecipeSettings('glitch-cut', values));
  const engine = { ...canvasLabRecipeSettings('glitch-cut'), seed: 99 };
  assert.deepEqual(batchRecipe({ templateId: 'glitch-cut', settings: engine }).settings, engine);
  const finish = batchRecipe({ templateId: 'image-finish', values: { preset: 'noir' } });
  assert.equal(finish.settings.preset, 'noir');
  assert.equal(finish.settings.intensity, AGENT_CATALOG.find(t => t.id === 'image-finish').fields.find(f => f.id === 'intensity').default);
  assert.throws(() => batchRecipe({ templateId: 'image-finish', values: { preset: 'remote' } }), /preset/);
  assert.throws(() => batchRecipe(null), TypeError);
});

const file = (name, text = name) => new File([text], name, { type: 'image/png' });
const later = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a batch keeps file order, stays within its concurrency and reports a bad picture without stopping', async () => {
  const files = ['b.png', 'a.png', 'bad.png', 'a.png', 'd.png'].map((name, i) => file(name, `${name}${i}`));
  let active = 0, peak = 0; const seen = [], events = [];
  const run = async (picture, settings, { index }) => {
    active++; peak = Math.max(peak, active);
    await later([30, 5, 10, 1, 15][index]);
    active--;
    if (picture.name === 'bad.png') throw new Error('The result exceeds 20 MB. Choose smaller dimensions.');
    return { blob: new Blob([`out-${index}`]), width: 100 + index, height: 50, filename: 'x.png' };
  };
  const batch = await runRecipeBatch({ templateId: 'glitch-cut', values: { seed: 3 } }, files, { concurrency: 2, run, sdkVersion: '0.6.0', onResult: result => { seen.push(result.index); throw new Error('host bug'); }, onProgress: event => events.push(event) });
  assert.equal(peak, 2);
  assert.deepEqual(batch.results.map(result => result.index), [0, 1, 2, 3, 4]);
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4]);
  assert.notDeepEqual(seen, [0, 1, 2, 3, 4], 'results arrive as they finish');
  assert.equal(batch.made, 4); assert.equal(batch.failed, 1);
  const bad = batch.results[2];
  assert.equal(bad.ok, false); assert.equal(bad.code, 'too-large'); assert.match(bad.error, /20 MB/);
  assert.deepEqual(batch.results.filter(r => r.ok).map(r => r.filename), ['1-b.png', '2-a.png', '4-a.png', '5-d.png']);
  // Each record is the very record a single run of the same picture makes.
  const settings = canvasLabRecipeSettings('glitch-cut', { seed: 3 });
  const expected = createRunRecord({ templateId: 'glitch-cut', settings, sdkVersion: '0.6.0', inputsDigest: await digestInputs([files[3]]), output: { width: 103, height: 50 } });
  assert.equal(batch.results[3].record.hash, expected.hash);
  assert.equal(batch.results[3].record.seed, 3);
  const last = events.at(-1);
  assert.equal(last.stage, 'ready'); assert.equal(last.progress, 1); assert.equal(last.done, 5); assert.equal(last.failed, 1); assert.equal(last.active, 0);
  assert.ok(events.some(event => event.active === 2));
  assert.match(describeProgress(events.find(event => event.done === 2)), /2 of 5/);
});

test('cancelling stops starting pictures and rejects once the ones in flight stop', async () => {
  const controller = new AbortController(); const started = [];
  const run = (picture, settings, { signal, index }) => new Promise((resolve, reject) => {
    started.push(index);
    if (index === 2) controller.abort();
    const timer = setTimeout(() => resolve({ blob: new Blob(['x']), width: 1, height: 1 }), 20);
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelled.', 'AbortError')); });
  });
  const files = Array.from({ length: 8 }, (_, i) => file(`${i}.png`));
  await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, files, { concurrency: 3, run, signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(started, [0, 1, 2]);
  await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, files, { run, signal: controller.signal }), { name: 'AbortError' });
});

test('batch inputs are bounded', async () => {
  const run = () => ({ blob: new Blob(['x']), width: 1, height: 1 });
  await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, [], { run }), RangeError);
  await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, Array.from({ length: BATCH_LIMITS.files + 1 }, () => file('a.png')), { run }), RangeError);
  for (const concurrency of [0, 5, 1.5]) await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, [file('a.png')], { run, concurrency }), RangeError);
  await assert.rejects(runRecipeBatch({ templateId: 'print-shop' }, [file('a.png')], { run: 'eval' }), TypeError);
  const empty = await runRecipeBatch({ templateId: 'print-shop' }, [file('a.png')], { run: () => ({ width: 1 }) });
  assert.equal(empty.results[0].ok, false); assert.match(empty.results[0].error, /no picture/);
});

test('the default engine runs the real canvas composition for each picture', async () => {
  const previous = Object.fromEntries(['document', 'createImageBitmap'].map(key => [key, globalThis[key]]));
  globalThis.createImageBitmap = async () => ({ width: 600, height: 300, close() {} });
  globalThis.document = { createElement() {
    const canvas = { width: 0, height: 0 };
    const context = new Proxy({ measureText: text => ({ width: text.length * 6 }), createLinearGradient: () => ({ addColorStop() {} }), getImageData: () => { throw new Error('no pixels'); } }, { get: (target, key) => key in target ? target[key] : typeof key === 'string' && /^[a-z]/.test(key) && !['font', 'fillStyle', 'strokeStyle', 'globalAlpha', 'textAlign', 'textBaseline', 'filter', 'lineWidth', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'lineJoin', 'letterSpacing'].includes(key) ? () => {} : undefined, set: (target, key, value) => { target[key] = value; return true; } });
    canvas.getContext = () => context;
    canvas.toBlob = callback => callback(new Blob([`png ${canvas.width}x${canvas.height}`], { type: 'image/png' }));
    return canvas;
  } };
  try {
    const png = name => new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])], name, { type: 'image/png' });
    const batch = await runRecipeBatch({ templateId: 'mockup-maker', values: {} }, [png('one.png'), new File(['not a picture'], 'notes.txt', { type: 'text/plain' }), png('two.png')], { concurrency: 1 });
    assert.equal(batch.made, 2);
    assert.equal(batch.results[1].ok, false);
    assert.equal(batch.results[0].output.width, 1200);
    assert.match(batch.results[0].record.inputsDigest, /^(sha256|h64):/);
  } finally { for (const [key, value] of Object.entries(previous)) if (value === undefined) delete globalThis[key]; else globalThis[key] = value; }
});

test('a batch ZIP holds every made picture and a manifest of run records and failures', async () => {
  const run = (picture, settings, { index }) => { if (index === 1) throw new Error('Could not decode this image.'); return { blob: new Blob([`picture ${index}`]), width: 10, height: 20, filename: 'x.png' }; };
  const files = [file('Summer Trip.png'), file('broken.png'), file('Summer Trip.png')];
  const batch = await runRecipeBatch({ templateId: 'poster-lab' }, files, { run, sdkVersion: '0.6.0' });
  const read = readZip(new Uint8Array(await (await createBatchZip(batch, { folder: 'poster-lab' })).arrayBuffer()));
  assert.deepEqual(read.map(entry => entry.name), ['poster-lab/1-Summer-Trip.png', 'poster-lab/3-Summer-Trip.png', 'poster-lab/manifest.json']);
  assert.equal(read[1].data.toString(), 'picture 2');
  const manifest = JSON.parse(read[2].data.toString());
  assert.equal(manifest.kind, 'optimai-batch'); assert.equal(manifest.made, 2); assert.equal(manifest.failed, 1);
  assert.deepEqual(manifest.failures, [{ index: 1, code: 'unreadable', error: 'Could not decode this image.' }]);
  for (const entry of manifest.files) assert.equal(parseRunRecord(entry.record).hash, entry.record.hash);
  assert.equal(JSON.stringify(manifest).includes('broken'), false, 'source names stay out by default');
  const named = JSON.parse(readZip(new Uint8Array(await (await createBatchZip(batch, { sourceNames: true })).arrayBuffer())).at(-1).data.toString());
  assert.equal(named.failures[0].source, 'broken.png');
  await assert.rejects(createBatchZip(batch, { folder: '../out' }), /relative path/);
  await assert.rejects(createBatchZip({}), TypeError);
});
