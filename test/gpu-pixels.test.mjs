import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { GPU_PIXEL_LIMITS, GPU_PIXEL_SHADER, GPU_PRINT_LOOKS, GPU_PRINT_SHADER, createGpuPixelProcessor, gpuPixelDispatch, gpuPixelSettings, gpuPrintPlan } from '../src/gpu-pixels.mjs';
import { bayerMatrix, blueNoiseMatrix, planPrintGrain, PRINT_ELLIPSE, printDarkTable, printPixels, printScreen, printToneLevels, resolvePrint } from '../src/print.mjs';
import { gradePixels, resolveGrade } from '../src/color-grade.mjs';
import { applyLut, filmLut } from '../src/lut.mjs';

function card(width = 48, height = 32) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0, s = 7; i < pixels.length; i += 4) { s = (s * 1103515245 + 12345) >>> 0; pixels.set([(i / 4) % width * 5, Math.floor(i / 4 / width) * 8, s >>> 24, 128 + (i % 97)], i); }
  return pixels;
}
const cpu = (pixels, width, height, { grade, seed = 0, lut, amount = 1, rows } = {}) => {
  if (grade) gradePixels(pixels, width, height, grade, { seed, rows });
  if (lut) applyLut(pixels, width, height, lut, { amount, rows });
  return pixels;
};

/**
 * A fake WebGPU device. Its "shader" stands in for the real one: it inverts RGB of every uploaded pixel and
 * keeps alpha, so the test can see exactly which bytes went up, which came back and where they landed.
 */
function fakeGpu({ failSubmit = false, noAdapter = false } = {}) {
  const log = { buffers: [], writes: [], dispatches: [], submits: 0, destroyed: 0, deviceDestroyed: 0, shaders: [] };
  let lose;
  const buffer = ({ size, usage }) => {
    const data = new Uint8Array(size), b = { size, usage, data, destroy() { log.destroyed++; b.gone = true; }, mapAsync: async () => {}, getMappedRange: (offset, length) => data.slice(offset, offset + length).buffer, unmap() {} };
    log.buffers.push(b);
    return b;
  };
  let pending = [];
  const device = {
    lost: new Promise(resolve => { lose = resolve; }),
    queue: {
      writeBuffer(target, offset, source) {
        const bytes = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source);
        target.data.set(bytes, offset);
        log.writes.push({ target, bytes: bytes.length });
      },
      submit() { log.submits++; for (const run of pending) run(); pending = []; },
    },
    createBuffer: buffer,
    createShaderModule: ({ code }) => { log.shaders.push(code); return { code }; },
    createComputePipeline: () => ({ getBindGroupLayout: () => ({}) }),
    createBindGroup: ({ entries }) => ({ entries }),
    createCommandEncoder() {
      const steps = [];
      return {
        beginComputePass: () => ({ setPipeline() {}, setBindGroup(_, group) { steps.group = group; }, dispatchWorkgroups(x, y) { log.dispatches.push([x, y]); }, end() {} }),
        copyBufferToBuffer(from, fromOffset, to, toOffset, size) {
          const { entries } = steps.group, settings = new Uint32Array(entries[1].resource.buffer.data.buffer.slice(0, 32));
          log.settings = settings; log.tables = entries[2].resource.buffer;
          steps.push(() => {
            for (let i = 0; i < settings[2] * 4; i++) if ((i & 3) !== 3) from.data[i] = 255 - from.data[i];
            to.data.set(from.data.subarray(fromOffset, fromOffset + size), toOffset);
          });
        },
        finish: () => { pending.push(...steps); return {}; },
      };
    },
    pushErrorScope() {},
    popErrorScope: async () => failSubmit ? { message: 'Fake validation failure.' } : null,
    destroy() { log.deviceDestroyed++; },
  };
  const gpu = { requestAdapter: async () => noAdapter ? null : { requestDevice: async () => device } };
  return { gpu, device, log, lose: info => lose(info) };
}
const inverted = (pixels, from = 0, to = pixels.length) => pixels.map((value, i) => i >= from && i < to && (i & 3) !== 3 ? 255 - value : value);

test('without WebGPU the processor runs the CPU functions and gives their exact bytes', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null });
  assert.equal(processor.backend, 'cpu');
  assert.match(processor.reason, /no WebGPU/);
  const cases = [{ grade: 'noir', seed: 9 }, { lut: filmLut('matte'), amount: 0.6 }, { grade: resolveGrade('warm', 0.5), lut: filmLut('golden'), rows: [5, 20] }, { grade: { grain: 1, exposure: 0.4 }, seed: 4294967295 }];
  for (const options of cases) assert.deepEqual(await processor.run(card(), 48, 32, options), cpu(card(), 48, 32, options));
  assert.deepEqual(await processor.gradePixels(card(), 48, 32, 'cool', { seed: 2 }), gradePixels(card(), 48, 32, 'cool', { seed: 2 }), 'gradePixels keeps the CPU arguments.');
  assert.deepEqual(await processor.applyLut(card(), 48, 32, filmLut('teal-amber'), { amount: 0.3 }), applyLut(card(), 48, 32, filmLut('teal-amber'), { amount: 0.3 }), 'applyLut keeps the CPU arguments.');
  const same = card();
  assert.equal(await processor.run(same, 48, 32, { grade: 'punchy' }), same, 'Pixels change in place and the same array comes back.');
  assert.equal((await createGpuPixelProcessor({ gpu: fakeGpu({ noAdapter: true }).gpu })).reason, 'No graphics adapter was offered.');
  await assert.rejects(createGpuPixelProcessor({ gpu: null, fallback: false }), /no WebGPU/, 'fallback: false refuses to start on the CPU.');
});

test('both paths refuse the same calls with the same words, as rejected promises', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null });
  await assert.rejects(processor.run(card(), 0, 32, { grade: 'noir' }), /Grade size must be whole pixels/);
  await assert.rejects(processor.run(new Uint8ClampedArray(8), 48, 32, { lut: filmLut('matte') }), /LUT pixels must be an RGBA/);
  await assert.rejects(processor.run(card(), 48, 32, { grade: 'noir', rows: [4, 40] }), /rows must be a \[start, end\) range/);
  await assert.rejects(processor.run(card(), 48, 32, { grade: 'sepia' }), /supported grade preset/);
  await assert.rejects(processor.run(card(), 48, 32, { grade: 'noir', seed: -1 }), /seed must be a whole number/);
  await assert.rejects(processor.run(card(), 48, 32, { lut: { size: 3 } }), /Use a LUT from/);
  await assert.rejects(processor.run(card(), 48, 32, { lut: filmLut('matte'), amount: 2 }), /amount must be a number from 0 to 1/);
  const aborted = AbortSignal.abort(new Error('Stopped.'));
  await assert.rejects(processor.run(card(), 48, 32, { grade: 'noir', signal: aborted }), /Stopped/);
  processor.destroy();
  await assert.rejects(processor.run(card(), 48, 32, { grade: 'noir' }), /destroyed/);
});

test('the settings block carries the CPU grade numbers, the band and the LUT domain', () => {
  const grade = resolveGrade({ exposure: 1, contrast: 0.5, fade: 0.1, saturation: 1.5, vibrance: -0.5, temperature: 0.5, tint: -0.25, shadowHue: 90, shadowTint: 0.05, highlightHue: 180, highlightTint: 0.1, grain: 0.5 });
  const lut = Object.freeze({ ...filmLut('golden'), domainMin: [0.1, 0, 0], domainMax: [0.9, 1, 2] });
  const { buffer, flags } = gpuPixelSettings({ width: 640, start: 12, count: 6400, grade, seed: 4294967295, lut, amount: 0.25 });
  const words = new Uint32Array(buffer), floats = new Float32Array(buffer);
  assert.equal(buffer.byteLength, 128);
  assert.equal(flags, 7, 'grade, LUT and grain');
  assert.deepEqual([...words.subarray(0, 6)], [640, 12, 6400, 7, 4294967295, 33]);
  const close = (index, value) => assert.ok(Math.abs(floats[index] - value) < 1e-6, `word ${index}: ${floats[index]} ≈ ${value}`);
  [[8, 2], [9, 1], [10, 0.1], [11, 1.5], [12, -0.5], [13, -0.01], [14, 0.02], [15, 0.045], [16, 0], [17, 0.05], [18, -0.1], [19, 0], [20, 0.25], [24, 0.1], [28, 0.9], [30, 2], [31, 1]].forEach(([index, value]) => close(index, value));
  assert.equal(gpuPixelSettings({ width: 4, count: 16, grade: resolveGrade('punchy', 0) }).flags, 0, 'An identity grade does no work.');
  assert.equal(gpuPixelSettings({ width: 4, count: 16, grade: resolveGrade('noir') }).flags, 5, 'Noir carries grain.');
  assert.equal(gpuPixelSettings({ width: 4, count: 16, lut, amount: 0 }).flags, 0, 'Amount 0 skips the LUT.');
});

test('the dispatch grid covers every pixel within the per-dimension limit', () => {
  assert.deepEqual(gpuPixelDispatch(1), [1, 1]);
  assert.deepEqual(gpuPixelDispatch(0), [1, 1]);
  for (const count of [63, 64, 65, 4_194_304, 4_194_305, GPU_PIXEL_LIMITS.pixels]) {
    const [x, y] = gpuPixelDispatch(count);
    assert.ok(x <= GPU_PIXEL_LIMITS.dispatch && y <= GPU_PIXEL_LIMITS.dispatch);
    assert.ok(x * y * GPU_PIXEL_LIMITS.workgroup >= count, `${count} pixels fit`);
    assert.ok((x * (y - 1)) * GPU_PIXEL_LIMITS.workgroup < count, `${count}: no empty row of workgroups`);
  }
});

test('on WebGPU only the band goes up, comes back in place and alpha is kept; buffers are reused', async () => {
  const { gpu, log } = fakeGpu();
  const processor = await createGpuPixelProcessor({ gpu });
  assert.equal(processor.backend, 'webgpu');
  assert.equal(processor.reason, '');
  assert.match(log.shaders[0], /fn main/);
  const pixels = card();
  await processor.run(pixels, 48, 32, { grade: 'noir', seed: 3, rows: [4, 10] });
  assert.deepEqual(pixels, inverted(card(), 4 * 48 * 4, 10 * 48 * 4), 'Rows 4–9 changed; alpha and every other row did not.');
  assert.deepEqual([...log.settings.subarray(0, 5)], [48, 4, 6 * 48, 5, 3]);
  assert.deepEqual(log.dispatches.at(-1), gpuPixelDispatch(6 * 48));
  const before = log.buffers.length;
  const lut = filmLut('matte');
  await processor.run(card(), 48, 32, { lut });
  const lutBuffer = log.tables;
  assert.equal(lutBuffer.size, (256 + lut.table.length) * 4, 'The decode table and the LUT share one buffer.');
  assert.deepEqual(new Float32Array(lutBuffer.data.buffer).subarray(256, 259), lut.table.subarray(0, 3));
  await processor.run(card(), 48, 32, { lut, grade: 'warm' });
  assert.equal(log.tables, lutBuffer, 'A LUT is uploaded once and kept.');
  assert.equal(log.buffers.length, before + 3, 'Pixel and readback buffers are reused; only the LUT and per-run settings are new.');
  const idle = log.submits;
  await processor.run(card(), 48, 32, { grade: 'original', lut, amount: 0 });
  await processor.run(card(), 48, 32, { grade: 'noir', rows: [3, 3] });
  assert.equal(log.submits, idle, 'Nothing to do sends nothing to the graphics card.');
  processor.destroy();
  assert.equal(log.deviceDestroyed, 1, 'A device it opened itself is closed.');
});

test('runs queue in call order, and a shared device is left open', async () => {
  const { device, log } = fakeGpu();
  const processor = await createGpuPixelProcessor({ device });
  const order = [], a = card(), b = card(16, 8);
  await Promise.all([processor.run(a, 48, 32, { grade: 'noir' }).then(() => order.push('a')), processor.run(b, 16, 8, { grade: 'noir' }).then(() => order.push('b'))]);
  assert.deepEqual(order, ['a', 'b']);
  assert.deepEqual(a, inverted(card()));
  assert.deepEqual(b, inverted(card(16, 8)));
  processor.destroy(); processor.destroy();
  assert.equal(log.deviceDestroyed, 0);
});

test('a refused pass or a lost device switches to the CPU with a reason, unless fallback is off', async () => {
  const failing = fakeGpu({ failSubmit: true });
  const processor = await createGpuPixelProcessor({ gpu: failing.gpu });
  assert.equal(processor.backend, 'webgpu');
  assert.deepEqual(await processor.run(card(), 48, 32, { grade: 'cool', lut: filmLut('golden') }), cpu(card(), 48, 32, { grade: 'cool', lut: filmLut('golden') }), 'The CPU redoes the run on untouched pixels.');
  assert.equal(processor.backend, 'cpu');
  assert.equal(processor.reason, 'Fake validation failure.');
  const strict = await createGpuPixelProcessor({ gpu: fakeGpu({ failSubmit: true }).gpu, fallback: false });
  await assert.rejects(strict.run(card(), 48, 32, { grade: 'noir' }), /Fake validation failure/);
  const losing = fakeGpu();
  const lost = await createGpuPixelProcessor({ gpu: losing.gpu });
  losing.lose({ message: 'driver reset' });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(lost.backend, 'cpu');
  assert.match(lost.reason, /lost: driver reset/);
  assert.deepEqual(await lost.run(card(), 48, 32, { grade: 'noir' }), cpu(card(), 48, 32, { grade: 'noir' }));
});

test('the shader uses the same color math as the CPU grade (drift guard)', () => {
  const source = readFileSync(new URL('../src/color-grade.mjs', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('function gradeFunction'), source.indexOf('const checkSeed'));
  const constants = [...new Set(body.match(/\d+\.\d{6,}/g))];
  assert.ok(constants.length >= 27, 'The OKLab matrices are found.');
  for (const constant of constants) assert.ok(GPU_PIXEL_SHADER.includes(constant), `shader has ${constant}`);
  for (const hex of ['0x27d4eb2d', '0x165667b1', '0x85ebca6b', '0xc2b2ae35', '0x9e3779b9']) assert.ok(source.includes(hex) && GPU_PIXEL_SHADER.includes(hex), `grain hash ${hex}`);
  for (const binding of [0, 1, 2, 3]) assert.match(GPU_PIXEL_SHADER, new RegExp(`@binding\\(${binding}\\)`));
  assert.match(GPU_PIXEL_SHADER, /@workgroup_size\(64\)/);
});

// ── Print on the graphics card ──────────────────────────────────────────────

/**
 * A fake device for `print()`. Its histogram pass counts luma like the real shader; its last pass stands in for
 * the shader by printing the uploaded bytes with the CPU function and the settings the test set, so the test sees
 * which bytes went up, which tables were written and where the result landed.
 */
function fakePrintGpu(stand, { failAt = 0 } = {}) {
  const log = { submits: 0, entries: [], clears: [], tableWrites: [], destroyed: 0 };
  const buffer = ({ size, usage }) => { const data = new Uint8Array(size), b = { size, usage, data, destroy() { log.destroyed++; }, mapAsync: async () => {}, getMappedRange: (o, n) => data.slice(o, o + n).buffer, unmap() {} }; return b; };
  let pending = [], tables = null;
  const device = {
    lost: new Promise(() => {}),
    queue: {
      writeBuffer(target, offset, source) { const bytes = ArrayBuffer.isView(source) ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength) : new Uint8Array(source); target.data.set(bytes, offset); if (target === tables) log.tableWrites.push({ offset, words: bytes.length / 4 }); },
      submit() { log.submits++; for (const run of pending) run(); pending = []; },
    },
    createBuffer(options) { const b = buffer(options); if (options.size === 4672 * 4) tables = b; return b; },
    createShaderModule: ({ code }) => ({ code }),
    createBindGroupLayout: options => options,
    createPipelineLayout: options => options,
    createComputePipeline: ({ compute }) => ({ entry: compute.entryPoint, getBindGroupLayout: () => ({}) }),
    createBindGroup: ({ entries }) => ({ entries }),
    createCommandEncoder() {
      const steps = [];
      return {
        clearBuffer(target, offset, size) { log.clears.push(size); steps.push(() => target.data.fill(0, offset, offset + size)); },
        beginComputePass() {
          let entry, group;
          return { setPipeline(p) { entry = p.entry; }, setBindGroup(_, g) { group = g; }, dispatchWorkgroups() { log.entries.push(entry); const [pixels, settings, work] = group.entries.map(e => e.resource);
            steps.push(() => {
              const width = new Uint32Array(settings.buffer.data.buffer)[0], height = new Uint32Array(settings.buffer.data.buffer)[1], words = new Uint32Array(work.buffer.data.buffer), rgba = pixels.buffer.data.subarray(0, pixels.size);
              if (entry === 'histogram') for (let i = 0; i < rgba.length; i += 4) words[(54 * rgba[i] + 183 * rgba[i + 1] + 19 * rgba[i + 2] + 128) >> 8]++;
              if (entry === 'dither' || entry === 'halftone') printPixels(rgba, width, height, stand, rgba);
            }); }, end() {} };
        },
        copyBufferToBuffer(from, fromOffset, to, toOffset, size) { steps.push(() => to.data.set(from.data.subarray(fromOffset, fromOffset + size), toOffset)); },
        finish: () => { pending.push(...steps); return {}; },
      };
    },
    pushErrorScope() {},
    popErrorScope: async () => log.submits === failAt ? { message: 'Fake print failure.' } : null,
    destroy() {},
  };
  return { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }) }, log, tables: () => tables };
}

test('without WebGPU print() gives printPixels bytes for every look, in place, with the same refusals', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null }), pixels = card(61, 37);
  for (const look of ['riso', 'halftone', 'floyd-steinberg', 'bayer', 'blue-noise']) {
    const options = { look, scale: 2, seed: 11, amount: 70 }, same = new Uint8ClampedArray(pixels);
    assert.equal(await processor.print(same, 61, 37, options), same);
    assert.deepEqual(same, printPixels(pixels, 61, 37, options), look);
    assert.equal(processor.printBackend(options), 'cpu');
  }
  const untouched = new Uint8ClampedArray(pixels);
  assert.deepEqual(await processor.print(untouched, 61, 37, { amount: 0 }), pixels, 'Amount 0 leaves the frame alone.');
  await assert.rejects(processor.print(pixels, 61, 37, { look: 'woodcut' }), /supported print look/);
  await assert.rejects(processor.print(pixels, 61, 37, { scale: 13 }), /scale is a whole number/);
  await assert.rejects(processor.print(pixels.subarray(4), 61, 37), /width × height × 4/);
  await assert.rejects(processor.print(pixels, 0, 37), /Print frames are/);
  const controller = new AbortController(); controller.abort(new Error('Stopped.'));
  await assert.rejects(processor.print(new Uint8ClampedArray(pixels), 61, 37, {}, { signal: controller.signal }), /Stopped/);
});

test('the print plan packs the CPU seeds, inks and darkness numbers and sizes the work buffer', () => {
  const riso = resolvePrint({ look: 'riso', scale: 3, seed: 42, amount: 50, inks: 'orange + teal', dotGain: 0.3 }), plan = gpuPrintPlan(riso, 100, 40);
  const u = new Uint32Array(plan.buffer), i = new Int32Array(plan.buffer), f = new Float32Array(plan.buffer), grain = planPrintGrain('riso', 42, 100);
  assert.deepEqual([...u.slice(0, 12)], [100, 40, 34, 14, 2, 3, 12, 128, 4000, 34 * 14, 256, 101]);
  assert.deepEqual([...u.slice(12, 15)], [0xff, 0x6c, 0x2f]); assert.deepEqual([...u.slice(20, 23)], [0x00, 0x83, 0x8a]); assert.deepEqual([...u.slice(16, 19)], [0xf4, 0xef, 0xe6]);
  assert.deepEqual([...u.slice(24, 27), ...u.slice(28, 31)], grain.grains.flatMap(g => [g.ox, g.oy, g.turn]));
  assert.deepEqual([...i.slice(32, 34)], [...grain.shift]);
  assert.ok(Math.abs(f[39] - 0.3) < 1e-7, 'Dot gain rides with the first ink.');
  assert.equal(plan.words, 256 + 34 * 14); assert.equal(plan.satWords, 0);
  assert.deepEqual(plan.passes.map(p => p.entry), ['histogram', 'cells', 'dither']);
  const dots = gpuPrintPlan(resolvePrint({ look: 'halftone dots', scale: 2 }), 100, 40);
  assert.deepEqual(dots.passes.map(p => p.entry), ['histogram', 'rows', 'cols', 'halftone']);
  assert.equal(dots.satWords, 101 * 41); assert.equal(dots.words, 256 + 101 * 41); assert.equal(new Uint32Array(dots.buffer)[6], 8, 'Halftone cells are four times the scale.');
  assert.deepEqual(dots.passes[1].dispatch, gpuPixelDispatch(40)); assert.deepEqual(dots.passes[2].dispatch, gpuPixelDispatch(100));
  assert.throws(() => gpuPrintPlan(resolvePrint({ look: 'floyd-steinberg' }), 10, 10), /Floyd–Steinberg runs on the CPU/);
  assert.deepEqual(GPU_PRINT_LOOKS, ['riso', 'halftone', 'bayer', 'blue-noise']);
});

test('on WebGPU the histogram comes back, the CPU tone tables go up and the printed frame lands in place', async () => {
  const options = { look: 'bayer', scale: 2, amount: 80 }, fake = fakePrintGpu(options), processor = await createGpuPixelProcessor({ gpu: fake.gpu });
  assert.equal(processor.backend, 'webgpu'); assert.equal(processor.printBackend(options), 'webgpu'); assert.equal(processor.printBackend({ look: 'floyd-steinberg' }), 'cpu');
  const pixels = card(61, 37), out = new Uint8ClampedArray(pixels);
  assert.equal(await processor.print(out, 61, 37, options), out);
  assert.deepEqual(out, printPixels(pixels, 61, 37, options));
  assert.equal(fake.log.submits, 2, 'One submit for the histogram, one for the print.');
  assert.deepEqual(fake.log.entries, ['histogram', 'cells', 'dither']);
  const words = new Uint32Array(fake.tables().data.buffer), histogram = new Uint32Array(256);
  for (let i = 0; i < pixels.length; i += 4) histogram[(54 * pixels[i] + 183 * pixels[i + 1] + 19 * pixels[i + 2] + 128) >> 8]++;
  assert.deepEqual([...words.slice(0, 256)], [...printToneLevels(histogram, 61 * 37)], 'The tone stretch is the CPU table of the GPU histogram.');
  assert.deepEqual([...words.slice(256, 512)], [...printDarkTable(0.45)]);
  assert.deepEqual([...words.slice(512, 576)], [...bayerMatrix(8)]); assert.deepEqual([...words.slice(576)], [...blueNoiseMatrix(64)]);
  // Halftone clears its summed-area table; Floyd–Steinberg never touches the card.
  const dots = { look: 'halftone', scale: 1 }, fake2 = fakePrintGpu(dots), second = await createGpuPixelProcessor({ gpu: fake2.gpu }), frame = new Uint8ClampedArray(pixels);
  await second.print(frame, 61, 37, dots);
  assert.deepEqual(frame, printPixels(pixels, 61, 37, dots)); assert.deepEqual(fake2.log.entries, ['histogram', 'rows', 'cols', 'halftone']); assert.deepEqual(fake2.log.clears, [1024, 62 * 38 * 4]);
  const serial = new Uint8ClampedArray(pixels); await second.print(serial, 61, 37, { look: 'floyd-steinberg' });
  assert.deepEqual(serial, printPixels(pixels, 61, 37, { look: 'floyd-steinberg' })); assert.equal(fake2.log.submits, 2);
  second.destroy(); await assert.rejects(second.print(frame, 61, 37), /destroyed/);
});

test('a refused print pass switches to the CPU with exact bytes, unless fallback is off', async () => {
  const options = { look: 'riso', scale: 1, seed: 5 }, pixels = card(40, 30);
  for (const failAt of [1, 2]) {
    const processor = await createGpuPixelProcessor({ gpu: fakePrintGpu(options, { failAt }).gpu }), frame = new Uint8ClampedArray(pixels);
    await processor.print(frame, 40, 30, options);
    assert.deepEqual(frame, printPixels(pixels, 40, 30, options), `Failure at submit ${failAt} still prints the CPU bytes.`);
    assert.equal(processor.backend, 'cpu'); assert.match(processor.reason, /Fake print failure/);
  }
  const strict = await createGpuPixelProcessor({ gpu: fakePrintGpu(options, { failAt: 2 }).gpu, fallback: false });
  await assert.rejects(strict.print(new Uint8ClampedArray(pixels), 40, 30, options), /Fake print failure/);
});

test('the print shader keeps the CPU constants (drift guard)', () => {
  for (const text of ['54u * (word & 255u) + 183u', 'dark * 64u >', 'dark * 4096u >', '* 4096.0 + 0.5', '(c * ink + vec3<u32>(127u)) / 255u', '* i32(p.mix) + 128) >> 8u', '(cu - cv) * c * cell', 'sqrt(t / area) * cell', '(cu * co - cv * si) * cell', 'select(PI, PI * e, ellipse)', 'cover = (t / 2.0 - abs(fu)) * cell + 0.5', `let e = ${PRINT_ELLIPSE};`, 'gain(clamp(1.0 - f32(box)']) assert.ok(GPU_PRINT_SHADER.includes(text), text);
  for (const entry of ['histogram', 'cells', 'dither', 'rows', 'cols', 'halftone']) assert.match(GPU_PRINT_SHADER, new RegExp(`fn ${entry}\\(`));
});

// ── Camera and video frames ─────────────────────────────────────────────────

import { GPU_PRESENT_SHADER, frameSourceSize, gpuFrameShader } from '../src/gpu-pixels.mjs';

// A frame source: RGBA pixels with a size, like a canvas or bitmap the fakes can read.
const source = (width = 48, height = 32, extra = {}) => ({ width, height, pixels: card(width, height), ...extra });
const sample = (from, w, h) => {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = (Math.floor(y * from.height / h) * from.width + Math.floor(x * from.width / w)) * 4; out.set(from.pixels.subarray(s, s + 4), (y * w + x) * 4); }
  return out;
};
// A 2D canvas whose drawImage samples like the frame shader (nearest), so both paths can be compared byte for byte.
function flatCanvas({ webgpu = null } = {}) {
  const canvas = { width: 300, height: 150, kinds: [], image: null };
  const flat = {
    drawImage(from, x, y, w, h) { canvas.image = sample(from, w, h); },
    getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(canvas.image ?? new Uint8ClampedArray(w * h * 4)), width: w, height: h }),
    putImageData(image) { canvas.image = new Uint8ClampedArray(image.data); },
    clearRect() {},
  };
  canvas.getContext = kind => { canvas.kinds.push(kind); if (kind === 'webgpu') return webgpu ? (canvas.gpu = webgpu(canvas)) : null; if (canvas.gpu) return null; return flat; };
  return canvas;
}
const cpuFrame = (from, w, h, { grade, seed = 0, lut, amount = 1, print } = {}) => {
  const px = sample(from, w, h);
  if (grade) gradePixels(px, w, h, grade, { seed });
  if (lut) applyLut(px, w, h, lut, { amount });
  if (print) printPixels(px, w, h, typeof print === 'string' ? { look: print } : print, px);
  return px;
};

/**
 * A fake WebGPU device for frames that runs each pass by its entry point: `unpack` samples the source like the shader, `main` (the grade)
 * inverts RGB, `histogram` counts luma, `dither`/`halftone` print with the test's settings, and the render pass copies the pixel buffer to
 * the canvas texture. So the test sees exactly which steps ran, in which submit, and which bytes reached the canvas.
 */
function fakeFrameGpu(stand = null, { failAt = 0 } = {}) {
  const log = { submits: 0, entries: [], copies: 0, imports: 0, textures: 0, maps: 0, configure: null, done: 0, formats: [] };
  const buffer = ({ size }) => { const data = new Uint8Array(size), b = { size, data, destroy() {}, mapAsync: async () => { log.maps++; }, getMappedRange: (o, n) => data.slice(o, o + n).buffer, unmap() {} }; return b; };
  let pending = [];
  const device = {
    lost: new Promise(() => {}),
    queue: {
      writeBuffer(target, offset, src) { const bytes = ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength) : new Uint8Array(src); target.data.set(bytes, offset); },
      copyExternalImageToTexture({ source: from }, { texture }, size) { log.copies++; assert.deepEqual(size, [texture.width, texture.height]); texture.pixels = from.pixels; texture.from = from; },
      submit() { log.submits++; for (const run of pending) run(); pending = []; },
      onSubmittedWorkDone: async () => { log.done++; },
    },
    createBuffer: buffer,
    createTexture: ({ size: [width, height], format }) => { log.textures++; assert.equal(format, 'rgba8unorm'); return { width, height, destroy() {}, createView() { return { texture: this }; } }; },
    importExternalTexture: ({ source: from }) => { log.imports++; return { external: from }; },
    createShaderModule: ({ code }) => ({ code }),
    createBindGroupLayout: options => options,
    createPipelineLayout: options => options,
    createComputePipeline: ({ compute }) => ({ entry: compute.entryPoint, getBindGroupLayout: () => ({}) }),
    createRenderPipeline: ({ fragment }) => { log.formats.push(fragment.targets[0].format); return { entry: 'present', getBindGroupLayout: () => ({}) }; },
    createBindGroup: ({ entries }) => ({ entries }),
    createCommandEncoder() {
      const steps = [];
      const run = (entry, group, view) => {
        log.entries.push(entry);
        steps.push(() => {
          const [pixelsEntry, settings, third] = group.entries.map(e => e.resource), rgba = pixelsEntry.buffer.data.subarray(0, pixelsEntry.size);
          const words = new Uint32Array(settings.buffer.data.buffer), [width, height] = words;
          if (entry === 'unpack') { const from = third.external ?? third.texture.from; rgba.set(sample(from, width, height)); }
          if (entry === 'main') for (let i = 0; i < rgba.length; i++) if ((i & 3) !== 3) rgba[i] = 255 - rgba[i];
          if (entry === 'histogram') { const counts = new Uint32Array(third.buffer.data.buffer); for (let i = 0; i < rgba.length; i += 4) counts[(54 * rgba[i] + 183 * rgba[i + 1] + 19 * rgba[i + 2] + 128) >> 8]++; }
          if (entry === 'dither' || entry === 'halftone') printPixels(rgba, width, height, stand, rgba);
          if (entry === 'present') view.texture.image = new Uint8ClampedArray(rgba);
        });
      };
      return {
        clearBuffer(target, offset, size) { steps.push(() => target.data.fill(0, offset, offset + size)); },
        beginComputePass() { let entry, group; return { setPipeline(p) { entry = p.entry; }, setBindGroup(_, g) { group = g; }, dispatchWorkgroups() { run(entry, group); }, end() {} }; },
        beginRenderPass({ colorAttachments: [{ view, loadOp, storeOp }] }) { assert.equal(loadOp, 'clear'); assert.equal(storeOp, 'store'); let group; return { setPipeline() {}, setBindGroup(_, g) { group = g; }, draw(n) { assert.equal(n, 3); run('present', group, view); }, end() {} }; },
        copyBufferToBuffer(from, fromOffset, to, toOffset, size) { steps.push(() => to.data.set(from.data.subarray(fromOffset, fromOffset + size), toOffset)); },
        finish: () => { pending.push(...steps); return {}; },
      };
    },
    pushErrorScope() {},
    popErrorScope: async () => log.submits === failAt ? { message: 'Fake frame failure.' } : null,
    destroy() {},
  };
  // A WebGPU canvas context: getCurrentTexture's view lands the present pass's bytes on the canvas.
  const webgpu = canvas => ({ configure(options) { log.configure = options; }, getCurrentTexture() { const texture = { createView: () => ({ texture }) }; Object.defineProperty(texture, 'image', { set(v) { canvas.image = v; } }); return texture; } });
  return { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }), getPreferredCanvasFormat: () => 'bgra8unorm' }, device, log, webgpu };
}

test('frame sources report their pixel size the way browsers name it', () => {
  assert.deepEqual(frameSourceSize({ displayWidth: 1280, displayHeight: 720, codedWidth: 1296, width: 9 }), { width: 1280, height: 720 });
  assert.deepEqual(frameSourceSize({ videoWidth: 640, videoHeight: 480, width: 300, height: 150 }), { width: 640, height: 480 });
  assert.deepEqual(frameSourceSize({ naturalWidth: 800, naturalHeight: 600, width: 80, height: 60 }), { width: 800, height: 600 });
  assert.deepEqual(frameSourceSize({ width: 32, height: 16 }), { width: 32, height: 16 });
  assert.deepEqual(frameSourceSize({ videoWidth: 0, videoHeight: 0 }), { width: 0, height: 0 }, 'A video before its first frame has no size.');
  assert.deepEqual(frameSourceSize(null), { width: 0, height: 0 });
});

test('without WebGPU a frame is drawn, graded, LUT-ed and printed on the CPU, onto the canvas or back as pixels', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null }), from = source(), options = { grade: 'warm', seed: 3, lut: filmLut('matte'), amount: 0.5, print: { look: 'riso', scale: 2 } };
  const target = flatCanvas(), result = await processor.frame(from, { target, ...options });
  assert.deepEqual({ ...result }, { backend: 'cpu', width: 48, height: 32 });
  assert.deepEqual([target.width, target.height], [48, 32], 'The canvas takes the frame size.');
  assert.deepEqual(target.image, cpuFrame(from, 48, 32, options));
  assert.deepEqual(target.kinds, ['2d'], 'The CPU path never asks for a WebGPU context.');
  const scaled = await processor.frame(from, { target, width: 20, height: 13, print: 'bayer' });
  assert.deepEqual([scaled.width, target.width, target.height], [20, 20, 13]);
  assert.deepEqual(target.image, cpuFrame(from, 20, 13, { print: 'bayer' }));
  const Offscreen = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = class { constructor(w, h) { const c = flatCanvas(); Object.assign(c, { width: w, height: h }); return c; } };
  try {
    const back = await processor.frame(from, { grade: 'noir', seed: 2 });
    assert.equal(back.backend, 'cpu'); assert.deepEqual(back.pixels, cpuFrame(from, 48, 32, { grade: 'noir', seed: 2 }));
  } finally { if (Offscreen) globalThis.OffscreenCanvas = Offscreen; else delete globalThis.OffscreenCanvas; }
});

test('frames refuse what the image calls refuse, plus sources with no picture and canvases that are not canvases', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null });
  await assert.rejects(processor.frame({ videoWidth: 0, videoHeight: 0 }), /no picture yet/);
  await assert.rejects(processor.frame(source(), { width: 9000, height: 10 }), /8192 per side/);
  await assert.rejects(processor.frame(source(), { width: 4.5 }), /whole pixels/);
  await assert.rejects(processor.frame(source(), { target: {} }), /must be a canvas/);
  await assert.rejects(processor.frame(source(), { grade: 'sepia' }), /supported grade preset/);
  await assert.rejects(processor.frame(source(), { lut: { size: 3 } }), /Use a LUT from/);
  await assert.rejects(processor.frame(source(), { print: 'woodcut' }), /supported print look/);
  await assert.rejects(processor.frame(source(), { target: flatCanvas(), signal: AbortSignal.abort(new Error('Stopped.')) }), /Stopped/);
  processor.destroy();
  await assert.rejects(processor.frame(source()), /destroyed/);
});

test('on WebGPU a canvas source is copied on the card, graded and drawn on a WebGPU canvas in one submit with no read-back', async () => {
  const fake = fakeFrameGpu(), processor = await createGpuPixelProcessor({ gpu: fake.gpu }), from = source(), target = flatCanvas({ webgpu: fake.webgpu });
  const result = await processor.frame(from, { target, grade: 'noir', seed: 4 });
  assert.deepEqual({ ...result }, { backend: 'webgpu', width: 48, height: 32 });
  assert.deepEqual(target.image, inverted(sample(from, 48, 32)), 'Unpacked, graded (the fake inverts) and drawn.');
  assert.deepEqual(fake.log.entries, ['unpack', 'main', 'present']);
  assert.deepEqual([fake.log.submits, fake.log.maps, fake.log.copies, fake.log.imports], [1, 0, 1, 0], 'One submit and nothing read back.');
  assert.deepEqual(fake.log.configure, { device: fake.device, format: 'bgra8unorm', alphaMode: 'premultiplied' });
  assert.deepEqual(fake.log.formats, ['bgra8unorm']);
  // Same size: the copy texture, the canvas setup and the draw pipeline are reused; a new size makes a new texture.
  await processor.frame(from, { target });
  await processor.frame(source(20, 10), { target });
  assert.deepEqual(fake.log.entries.slice(3), ['unpack', 'present', 'unpack', 'present'], 'No grade, no grade pass.');
  assert.deepEqual([fake.log.textures, fake.log.formats.length, target.kinds.filter(k => k === 'webgpu').length], [2, 1, 1]);
  assert.deepEqual(target.image, sample(source(20, 10), 20, 10));
});

test('a VideoFrame is imported without a copy and kept until the card is done; pixels come back when there is no canvas', async () => {
  const Frame = globalThis.VideoFrame;
  globalThis.VideoFrame = class { constructor(from) { Object.assign(this, { displayWidth: from.width, displayHeight: from.height, codedWidth: from.width + 16, pixels: from.pixels }); } };
  try {
    const fake = fakeFrameGpu(), processor = await createGpuPixelProcessor({ gpu: fake.gpu }), frame = new globalThis.VideoFrame(source(64, 36));
    const target = flatCanvas({ webgpu: fake.webgpu });
    await processor.frame(frame, { target, width: 32, height: 18, grade: 'punchy' });
    assert.deepEqual([fake.log.imports, fake.log.copies, fake.log.done], [1, 0, 1], 'Imported, never copied, and the frame is held until the work is done.');
    assert.deepEqual(target.image, inverted(sample(frame, 32, 18)));
    const back = await processor.frame(frame, { grade: 'punchy' });
    assert.deepEqual(back.pixels, inverted(sample(frame, 64, 36)), 'Without a canvas the frame is read back.');
    assert.deepEqual([fake.log.maps, fake.log.done], [1, 1]);
  } finally { if (Frame) globalThis.VideoFrame = Frame; else delete globalThis.VideoFrame; }
});

test('frame prints stay on the card around the histogram; Floyd–Steinberg and 2D canvases read the frame back', async () => {
  const stand = { look: 'bayer', scale: 2, amount: 80 }, fake = fakeFrameGpu(stand), processor = await createGpuPixelProcessor({ gpu: fake.gpu }), from = source(61, 37);
  const target = flatCanvas({ webgpu: fake.webgpu });
  await processor.frame(from, { target, grade: 'cool', print: stand });
  const graded = inverted(sample(from, 61, 37));
  assert.deepEqual(target.image, printPixels(graded, 61, 37, stand));
  assert.deepEqual(fake.log.entries, ['unpack', 'main', 'histogram', 'cells', 'dither', 'present']);
  assert.deepEqual([fake.log.submits, fake.log.maps], [2, 1], 'Two submits; only the 1 KB histogram is read back.');
  // Floyd–Steinberg: the card grades, the frame comes back for the CPU, then goes up again to be drawn.
  await processor.frame(from, { target, grade: 'cool', print: 'floyd-steinberg' });
  assert.deepEqual(fake.log.entries.slice(6), ['unpack', 'main', 'present']);
  assert.deepEqual(target.image, printPixels(graded, 61, 37, { look: 'floyd-steinberg' }));
  // A canvas that already has a 2D context keeps it and gets the read-back frame.
  const flat = flatCanvas(); flat.getContext('2d');
  await processor.frame(from, { target: flat, print: stand });
  assert.deepEqual(flat.image, printPixels(sample(from, 61, 37), 61, 37, stand));
  assert.equal(processor.printBackend(stand), 'webgpu');
});

test('a refused frame falls back to the CPU, except on a canvas the card already draws, which asks for a new canvas', async () => {
  const from = source();
  const flatFail = fakeFrameGpu(null, { failAt: 1 }), first = await createGpuPixelProcessor({ gpu: flatFail.gpu }), flat = flatCanvas();
  const result = await first.frame(from, { target: flat, grade: 'warm', seed: 1 });
  assert.equal(result.backend, 'cpu'); assert.equal(first.backend, 'cpu'); assert.match(first.reason, /Fake frame failure/);
  assert.deepEqual(flat.image, cpuFrame(from, 48, 32, { grade: 'warm', seed: 1 }), 'The 2D canvas gets the exact CPU frame.');
  const later = fakeFrameGpu(null, { failAt: 2 }), second = await createGpuPixelProcessor({ gpu: later.gpu }), shown = flatCanvas({ webgpu: later.webgpu });
  await second.frame(from, { target: shown });
  await assert.rejects(second.frame(from, { target: shown, grade: 'noir' }), error => error.code === 'canvas-taken' && /Pass a new canvas/.test(error.message));
  assert.equal(second.backend, 'cpu');
  const fresh = flatCanvas({ webgpu: later.webgpu });
  assert.equal((await second.frame(from, { target: fresh, grade: 'noir' })).backend, 'cpu', 'A new canvas carries on, on the CPU.');
  assert.deepEqual(fresh.image, cpuFrame(from, 48, 32, { grade: 'noir' }));
  const strict = await createGpuPixelProcessor({ gpu: fakeFrameGpu(null, { failAt: 1 }).gpu, fallback: false });
  await assert.rejects(strict.frame(from, { target: flatCanvas() }), /Fake frame failure/);
});

test('the frame shaders read the right texture kind and draw exact, premultiplied bytes (drift guard)', () => {
  const copy = gpuFrameShader(), external = gpuFrameShader(true);
  assert.match(copy, /texture_2d<f32>/); assert.match(copy, /f\.height\), 0\)/, 'An RGBA8 texture is read at mip level 0.');
  assert.match(external, /texture_external/); assert.doesNotMatch(external, /, 0\);/, 'External textures take no mip level.');
  for (const code of [copy, external]) { assert.match(code, /fn unpack\(/); assert.match(code, /x \* f\.sw \/ f\.width/); assert.match(code, /\* 255\.0 \+ 0\.5/); }
  assert.match(GPU_PRESENT_SHADER, /@vertex fn vertex/); assert.match(GPU_PRESENT_SHADER, /@fragment fn fragment/);
  assert.match(GPU_PRESENT_SHADER, /var<storage, read> pixels/); assert.match(GPU_PRESENT_SHADER, /c\.rgb \* c\.a, c\.a/);
  assert.equal(GPU_PIXEL_LIMITS.side, 8192);
});

test('the print plan carries the halftone screen and the riso register to the card', () => {
  const classic = new Float32Array(gpuPrintPlan(resolvePrint({ look: 'halftone' }), 40, 30).buffer);
  assert.equal(classic.length * 4, 208, 'a 208-byte settings block');
  assert.deepEqual([...classic.slice(48, 52)], [Math.fround(Math.SQRT1_2), Math.fround(Math.SQRT1_2), 1, 0], 'the default screen takes the shader’s classic 45° path');
  const turned = new Float32Array(gpuPrintPlan(resolvePrint({ look: 'halftone', angle: 15, dot: 'line' }), 40, 30).buffer), [c, s] = printScreen(15);
  assert.deepEqual([...turned.slice(48, 52)], [Math.fround(c), Math.fround(s), 0, 2]);
  assert.equal(new Float32Array(gpuPrintPlan(resolvePrint({ look: 'halftone', dot: 'ellipse' }), 40, 30).buffer)[51], 1);
  // Settings objects from before angle and dot existed still print the classic screen.
  const legacy = { ...resolvePrint({ look: 'halftone' }) }; delete legacy.angle; delete legacy.dot; delete legacy.misregister;
  assert.deepEqual([...new Float32Array(gpuPrintPlan(legacy, 40, 30).buffer).slice(48, 52)], [...classic.slice(48, 52)]);
  for (const misregister of [0, 3]) assert.deepEqual([...new Int32Array(gpuPrintPlan(resolvePrint({ look: 'riso', seed: 42, misregister }), 100, 40).buffer).slice(32, 34)], [...planPrintGrain('riso', 42, 100, misregister).shift]);
});

test('without WebGPU print() takes the paper and screen settings too', async () => {
  const processor = await createGpuPixelProcessor({ gpu: null }), pixels = card(61, 37);
  for (const options of [{ look: 'halftone', angle: 20, dot: 'ellipse', paper: '#fff2d0' }, { look: 'riso', misregister: 2, scale: 1 }]) {
    const frame = new Uint8ClampedArray(pixels); await processor.print(frame, 61, 37, options);
    assert.deepEqual(frame, printPixels(pixels, 61, 37, options), JSON.stringify(options));
  }
  await assert.rejects(processor.print(new Uint8ClampedArray(pixels), 61, 37, { angle: 120 }), /screen angle/);
});
