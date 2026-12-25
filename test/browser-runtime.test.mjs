import assert from 'node:assert/strict';
import test from 'node:test';
import * as runtime from '../src/browser-runtime.mjs';
import { contrastRatio } from '../src/color.mjs';
import { fitTitle } from '../src/typeset.mjs';
import { checkSafeZone } from '../src/verify.mjs';

const image = (name = 'test.png', bytes = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0], type = 'image/png') => new File([new Uint8Array(bytes)], name, { type });

test('file and canvas limits reject unsupported media, empty images and excessive memory allocation', () => {
    assert.equal(runtime.validateLocalImageFile(image()), null);
    assert.match(runtime.validateLocalImageFile({ name: 'script.svg', type: 'image/svg+xml', size: 100 }), /PNG, JPEG or WebP/);
    assert.match(runtime.validateLocalImageFile({ name: 'empty.png', type: 'image/png', size: 0 }), /empty/);
    assert.match(runtime.validateLocalImageFile({ name: 'big.png', type: 'image/png', size: 20 * 1024 * 1024 + 1 }), /20 MB/);
    assert.throws(() => runtime.getToolOutputSize('image-filter', { width: 4097, height: 100 }), /4096/);
    assert.throws(() => runtime.getToolOutputSize('image-filter', { width: 4096, height: 4096 }), /16 million/);
    assert.throws(() => runtime.getToolOutputSize('image-filter', { width: NaN, height: 10 }), /whole numbers/);
    assert.throws(() => runtime.getToolOutputSize('image-grid', Array(2).fill({ width: 4000, height: 3000 })), /Together/);
    assert.throws(() => runtime.getToolOutputSize('image-grid', []), /1 and 8/);
    assert.throws(() => runtime.getToolOutputSize('unknown', { width: 100, height: 100 }), /cannot run locally/);
});

test('resize computes aspect ratios, preserves a one-sided original ratio and rejects invalid dimensions', () => {
    const source = { width: 1200, height: 800 };
    assert.deepEqual(runtime.getToolOutputSize('image-resize', source, { width: 800, ratio: '16:9' }), { width: 800, height: 450 });
    assert.deepEqual(runtime.getToolOutputSize('image-resize', source, { height: 800, ratio: '4:5' }), { width: 640, height: 800 });
    assert.deepEqual(runtime.getToolOutputSize('image-resize', source, { width: 600 }), { width: 600, height: 400 });
    assert.deepEqual(runtime.getToolOutputSize('image-resize', source, { height: 400 }), { width: 600, height: 400 });
    assert.deepEqual(runtime.getToolOutputSize('image-resize', source, { width: '300', height: '300' }), { width: 300, height: 300 });
    assert.throws(() => runtime.getToolOutputSize('image-resize', source, { width: '1e100' }), /Width/);
    assert.throws(() => runtime.getToolOutputSize('image-resize', source, { width: 1.5 }), /whole number/);
    assert.throws(() => runtime.getToolOutputSize('image-resize', source, { width: 4096, ratio: '9:16' }), /4096/);
    assert.throws(() => runtime.getToolOutputSize('image-resize', source, { ratio: 'untrusted' }), /supported ratio/);
});

test('grid produces a bounded whole-pixel canvas for different image counts and orientations', () => {
    assert.deepEqual(runtime.getToolOutputSize('image-grid', Array(3).fill({ width: 500, height: 300 }), { columns: 2, gap: 10 }), { width: 1010, height: 610 });
    for (const dimensions of [{ width: 1000, height: 1500 }, { width: 1500, height: 1000 }, { width: 1400, height: 1400 }]) {
        for (const count of [1, 2, 4, 8]) for (const columns of [1, 2, 4]) {
            const result = runtime.getToolOutputSize('image-grid', Array(count).fill(dimensions), { columns, gap: 80 });
            assert.ok(result.width <= 4096 && result.height <= 4096);
            assert.ok(result.width * result.height <= 16_000_000);
            assert.ok(Number.isInteger(result.width) && Number.isInteger(result.height));
        }
    }
    assert.throws(() => runtime.getToolOutputSize('image-grid', [{ width: 100, height: 100 }], { columns: 5 }), /Columns/);
    assert.throws(() => runtime.getToolOutputSize('image-grid', [{ width: 100, height: 100 }], { gap: -1 }), /Gap/);
});

async function browserHarness(run, overrides = {}) {
    const previous = Object.fromEntries(['document', 'createImageBitmap', 'Image', 'URL'].map(key => [key, global[key]]));
    const calls = { draw: [], filter: [], closed: 0, revoked: [], created: [], text: [] };
    const context = {
        save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {},
        drawImage(...args) { calls.draw.push(args); },
        measureText(text) { return { width: Array.from(text).length * Number(this.font?.match(/(\d+)px/)?.[1] || 10) * .6 }; },
        strokeText() {}, fillText(...args) { calls.text.push(args); },
        set filter(value) { calls.filter.push(value); },
    };
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob: callback => callback(new Blob(['generated'], { type: 'image/png' })) };
    global.document = { createElement: name => { assert.equal(name, 'canvas'); return canvas; } };
    global.createImageBitmap = overrides.createImageBitmap || (async () => ({ width: 600, height: 300, close() { calls.closed++; } }));
    global.URL = { createObjectURL(file) { assert.ok(file instanceof File); calls.created.push(file); return 'blob:local-image'; }, revokeObjectURL(url) { calls.revoked.push(url); } };
    if (overrides.Image) global.Image = overrides.Image;
    if (overrides.noBitmap) global.createImageBitmap = undefined;
    if (overrides.toBlob) canvas.toBlob = overrides.toBlob;
    if (overrides.getContext) canvas.getContext = overrides.getContext;
    if (overrides.context) { const custom = overrides.context(calls); canvas.getContext = () => custom; }
    try { await run({ calls, canvas, context }); }
    finally { for (const [key, value] of Object.entries(previous)) if (value === undefined) delete global[key]; else global[key] = value; }
}

test('a local filter exports PNG, sanitizes the filename and releases decoded pixels', async () => browserHarness(async h => {
    const output = await runtime.runLocalTool('image-filter', [image('../../my image.png')], { preset: 'noir', intensity: 50 });
    assert.equal(output.width, 600);
    assert.equal(output.height, 300);
    assert.equal(output.blob.type, 'image/png');
    assert.equal(output.filename, 'my-image-image-filter.png');
    assert.ok(h.calls.filter.some(value => value.includes('grayscale(0.5)')));
    assert.equal(h.calls.draw.length, 1);
    assert.equal(h.calls.closed, 1);
    assert.equal(h.canvas.width, 0);
    assert.equal(h.canvas.height, 0);
    assert.equal(h.calls.created.length, 0, 'The bitmap path never creates object URLs.');
}));

test('contain and grid draw real image transforms while title text remains plain canvas text', async () => browserHarness(async h => {
    const resize = await runtime.runLocalTool('image-resize', [image()], { width: 300, height: 300, fit: 'contain', background: '#fff' });
    assert.equal(resize.width, 300);
    assert.deepEqual(h.calls.draw[0].slice(1), [0, 75, 300, 150]);
    h.calls.draw.length = 0;
    const grid = await runtime.runLocalTool('image-grid', [image(), image()], { columns: 2, gap: 10 });
    assert.deepEqual({ width: grid.width, height: grid.height }, { width: 1210, height: 300 });
    assert.equal(h.calls.draw.length, 2);
    await runtime.runLocalTool('type-overlay', [image()], { title: '<script>alert(1)</script>', fontSize: 60, color: '#abcdef', position: 'center' });
    assert.ok(h.calls.text.length);
    assert.equal(h.calls.text.map(call => call[0]).join(''), '<script>alert(1)</script>');
    assert.equal(h.calls.closed, 4);
}));

test('validation happens before decoding and files cannot be replaced with arbitrary URLs', async () => browserHarness(async h => {
    await assert.rejects(runtime.runLocalTool('image-filter', ['https://example.com/image.png'], {}), /Remote URLs/);
    await assert.rejects(runtime.runLocalTool('image-filter', [image('fake.png', [1, 2, 3])], {}), /does not match/);
    await assert.rejects(runtime.runLocalTool('image-filter', [image(), image()], {}), /one image/);
    assert.equal(h.calls.closed, 0);
    assert.equal(h.calls.created.length, 0);
}));

test('failure after decoding releases every bitmap and the canvas', async () => browserHarness(async h => {
    await assert.rejects(runtime.runLocalTool('image-grid', [image(), image()], { background: 'url(https://example.com)' }), /hex color/);
    assert.equal(h.calls.closed, 2);
    assert.equal(h.canvas.width, 0);
    await assert.rejects(runtime.runLocalTool('type-overlay', [image()], { title: 'x'.repeat(301) }), /300 characters/);
    assert.equal(h.calls.closed, 3);
    await assert.rejects(runtime.runLocalTool('image-filter', [image()], { preset: 'unknown' }), /supported preset/);
    assert.equal(h.calls.closed, 4);
}));

test('decoded size limits release the current bitmap and all previously opened images', async () => {
    let closed = 0;
    await browserHarness(async () => {
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], {}), /4096/);
        assert.equal(closed, 1);
    }, { createImageBitmap: async () => ({ width: 10_000, height: 100, close() { closed++; } }) });
    await browserHarness(async h => {
        await assert.rejects(runtime.runLocalTool('image-grid', [image(), image()], {}), /Together/);
        assert.equal(closed, 3);
        assert.equal(h.calls.draw.length, 0);
    }, { createImageBitmap: async () => ({ width: 4000, height: 3000, close() { closed++; } }) });
});

test('an already cancelled run opens no files or canvas and a missing context releases its bitmap', async () => {
    await browserHarness(async h => {
        const controller = new AbortController(); controller.abort();
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], {}, controller.signal), { name: 'AbortError' });
        assert.equal(h.calls.closed, 0);
        assert.equal(h.calls.created.length, 0);
    });
    await browserHarness(async h => {
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], {}), /cannot create images/);
        assert.equal(h.calls.closed, 1);
        assert.equal(h.canvas.width, 0);
    }, { getContext: () => null });
});

test('abort during bitmap decode resolves promptly and disposes a late decoded bitmap', async () => {
    let resolveBitmap, closed = 0;
    const decoding = new Promise(resolve => { resolveBitmap = resolve; });
    await browserHarness(async h => {
        const controller = new AbortController();
        const running = runtime.runLocalTool('image-filter', [image()], {}, controller.signal);
        await new Promise(resolve => setImmediate(resolve));
        controller.abort();
        await assert.rejects(running, { name: 'AbortError' });
        resolveBitmap({ width: 600, height: 300, close() { closed++; } });
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(closed, 1);
        assert.equal(h.calls.draw.length, 0);
    }, { createImageBitmap: () => decoding });
});

test('fallback image decode revokes its local object URL on success and abort', async () => {
    const instances = [];
    class FallbackImage {
        naturalWidth = 200;
        naturalHeight = 100;
        set src(value) { this.value = value; if (value) queueMicrotask(() => this.onload?.()); }
        constructor() { instances.push(this); }
    }
    await browserHarness(async h => {
        await runtime.runLocalTool('image-filter', [image()], {});
        assert.deepEqual(h.calls.revoked, ['blob:local-image']);
        assert.equal(instances[0].value, '');
        assert.equal(instances[0].onload, null);
    }, { noBitmap: true, Image: FallbackImage });

    class PendingImage { set src(value) { this.value = value; } constructor() { instances.push(this); } }
    await browserHarness(async h => {
        const controller = new AbortController();
        const running = runtime.runLocalTool('image-filter', [image()], {}, controller.signal);
        await new Promise(resolve => setImmediate(resolve));
        controller.abort();
        await assert.rejects(running, { name: 'AbortError' });
        assert.deepEqual(h.calls.revoked, ['blob:local-image']);
        assert.equal(instances.at(-1).value, '');
        assert.equal(instances.at(-1).onload, null);
    }, { noBitmap: true, Image: PendingImage });
});

test('export failures and export cancellation do not keep canvas buffers or bitmaps', async () => {
    await browserHarness(async h => {
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], {}), /could not be exported/);
        assert.equal(h.calls.closed, 1);
        assert.equal(h.canvas.width, 0);
    }, { toBlob: callback => callback(null) });
    await browserHarness(async h => {
        const controller = new AbortController();
        const running = runtime.runLocalTool('image-filter', [image()], {}, controller.signal);
        await new Promise(resolve => setImmediate(resolve));
        controller.abort();
        await assert.rejects(running, { name: 'AbortError' });
        assert.equal(h.calls.closed, 1);
        assert.equal(h.canvas.width, 0);
    }, { toBlob() {} });
    await browserHarness(async h => {
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], {}), /exceeds 20 MB/);
        assert.equal(h.calls.closed, 1);
        assert.equal(h.canvas.width, 0);
    }, { toBlob: callback => callback(new Blob([new Uint8Array(20 * 1024 * 1024 + 1)])) });
});

/** An OffscreenCanvas reader whose thumbnail has a detailed subject on the far right. */
function withFocusReader(run) {
    const previous = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            return { drawImage() {}, getImageData(x, y, width, height) {
                const data = new Uint8ClampedArray(width * height * 4);
                for (let index = 0; index < width * height; index++) {
                    const column = index % width, subject = column >= width * .86;
                    data.set(subject ? (index % 3 ? [240, 80, 50, 255] : [250, 220, 90, 255]) : [120, 124, 122, 255], index * 4);
                }
                return { data };
            } };
        }
    };
    return Promise.resolve(run()).finally(() => { if (previous === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = previous; });
}

let decoded = 0;
const mixedSizes = { createImageBitmap: async () => (decoded++ % 2 ? { width: 300, height: 600, close() {} } : { width: 600, height: 300, close() {} }) };
test('cover resize and grid keep the subject in frame, with an explicit centred option', async () => withFocusReader(() => browserHarness(async h => {
    await runtime.runLocalTool('image-resize', [image()], { width: 300, height: 300 });
    assert.deepEqual(h.calls.draw[0].slice(1), [300, 0, 300, 300, 0, 0, 300, 300], 'A 600×300 source crops toward its right-hand subject.');
    h.calls.draw.length = 0;
    await runtime.runLocalTool('image-resize', [image()], { width: 300, height: 300, crop: 'center' });
    assert.deepEqual(h.calls.draw[0].slice(1), [-150, 0, 600, 300], 'crop: center keeps the classic cover transform.');
    h.calls.draw.length = 0;
    await runtime.runLocalTool('image-resize', [image()], { width: 300, height: 300, fit: 'contain' });
    assert.equal(h.calls.draw.at(-1).length, 5, 'contain never crops.');
    await runtime.runLocalTool('image-resize', [image()], { width: 1200, height: 600 });
    assert.equal(h.calls.draw.at(-1).length, 5, 'A matching aspect has nothing to crop and skips analysis.');
    await assert.rejects(runtime.runLocalTool('image-resize', [image()], { width: 300, crop: 'faces' }), /supported crop/);
})));

test('grid cells crop a differently shaped image toward its subject', async () => withFocusReader(() => browserHarness(async h => {
    decoded = 0;
    await runtime.runLocalTool('image-grid', [image(), image()], { columns: 2, gap: 0 });
    assert.equal(h.calls.draw.length, 2);
    assert.equal(h.calls.draw[0].length, 5, 'The first image sets the cell shape, so it is not cropped.');
    assert.equal(h.calls.draw[1].length, 9, 'The portrait image is cropped to the landscape cell.');
}, mixedSizes)));

test('Title Frame keeps its title readable over a bright image with an opposite halo, and ink: exact keeps the legacy look', async () => {
    const previous = globalThis.OffscreenCanvas;
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            return { drawImage() {}, getImageData(x, y, width, height) {
                const data = new Uint8ClampedArray(width * height * 4);
                for (let index = 0; index < width * height; index++) data.set(index % 3 ? [244, 246, 248, 255] : [226, 232, 238, 255], index * 4);
                return { data };
            } };
        }
    };
    try {
        await browserHarness(async h => {
            const readable = await runtime.runLocalTool('type-overlay', [image()], { title: 'Bright sky', color: '#ffffff', scrim: 'off' });
            assert.ok(['#f4f6f8', '#e2e8ee'].every(sky => contrastRatio(readable.ink, sky) >= 3), `${readable.ink} reads over the sky.`);
            assert.equal(h.context.fillStyle, readable.ink);
            assert.equal(h.context.strokeStyle, 'rgba(255, 255, 255, .7)', 'A dark title gets a light halo.');
            const exact = await runtime.runLocalTool('type-overlay', [image()], { title: 'Bright sky', color: '#ffffff', ink: 'exact' });
            assert.equal(exact.ink, '#ffffff');
            assert.equal(h.context.strokeStyle, 'rgba(0, 0, 0, .7)');
            await assert.rejects(runtime.runLocalTool('type-overlay', [image()], { ink: 'remote' }), /supported ink/);
        });
    } finally { if (previous === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = previous; }
    await browserHarness(async () => {
        assert.equal((await runtime.runLocalTool('type-overlay', [image()], { color: '#abc' })).ink, '#abc', 'Without pixel reads the chosen color is drawn unchanged.');
    });
});

/** A 2D context with readable pixels: every drawn pixel is a muted orange. */
const pixelContext = ({ tainted = false } = {}) => calls => ({
    save() {}, restore() {}, clearRect() { calls.cleared = true; },
    drawImage(...args) { calls.draw.push(args); },
    set filter(value) { calls.filter.push(value); },
    getImageData(x, y, width, height) {
        calls.reads = (calls.reads || 0) + 1;
        if (tainted) throw new DOMException('Tainted.', 'SecurityError');
        const data = new Uint8ClampedArray(width * height * 4);
        for (let index = 0; index < data.length; index += 4) data.set([200, 140, 90, 255], index);
        return { data, width, height };
    },
    putImageData(pixels) { calls.put = pixels; },
});

test('Image Finish grades per pixel in OKLab, without ctx.filter, and reports the engine', async () => {
    const { gradePixels, resolveGrade } = await import('../src/color-grade.mjs');
    await browserHarness(async h => {
        const output = await runtime.runLocalTool('image-filter', [image()], { preset: 'warm', intensity: 60 });
        assert.equal(output.colorEngine, 'pixel');
        assert.deepEqual(h.calls.filter, [], 'No CSS filter is used.');
        const expected = gradePixels(new Uint8ClampedArray([200, 140, 90, 255]), 1, 1, resolveGrade('warm', 0.6));
        assert.notDeepEqual([...expected], [200, 140, 90, 255]);
        assert.deepEqual([...h.calls.put.data.slice(0, 4)], [...expected], 'The canvas receives exactly the engine output.');
        assert.deepEqual([...h.calls.put.data.slice(-4)], [...expected], 'Every band is graded.');
        h.calls.reads = 0; h.calls.put = null;
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { preset: 'original' })).colorEngine, 'pixel');
        assert.equal(h.calls.reads, 0, 'original draws the image without reading pixels.');
        await runtime.runLocalTool('image-filter', [image()], { preset: 'noir', seed: 9 });
        const first = h.calls.put.data.slice();
        await runtime.runLocalTool('image-filter', [image()], { preset: 'noir', seed: 9 });
        assert.deepEqual(h.calls.put.data, first, 'The same seed reproduces the grain exactly.');
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { seed: -1 }), /Seed must be a whole number/);
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { colorEngine: 'webgl' }), /supported colorEngine/);
        assert.equal(h.calls.closed, 6, 'Every decoded image is released.');
    }, { context: pixelContext() });
});

test('Image Finish applies a film look or a creator .cube after the grade, scaled by intensity', async () => {
    const { gradePixels, resolveGrade } = await import('../src/color-grade.mjs');
    const { applyLut, filmLut, formatCubeLut, createLut } = await import('../src/lut.mjs');
    await browserHarness(async h => {
        const output = await runtime.runLocalTool('image-filter', [image()], { preset: 'warm', intensity: 80, film: 'golden' });
        assert.equal(output.lut, 'Golden');
        const graded = gradePixels(new Uint8ClampedArray([200, 140, 90, 255]), 1, 1, resolveGrade('warm', 0.8));
        const expected = applyLut(graded, 1, 1, filmLut('golden'), { amount: 0.8 });
        assert.deepEqual([...h.calls.put.data.slice(0, 4)], [...expected], 'The film look runs after the grade, at the same intensity.');
        assert.deepEqual([...h.calls.put.data.slice(-4)], [...expected]);
        await runtime.runLocalTool('image-filter', [image()], { preset: 'original', film: 'matte' });
        assert.deepEqual([...h.calls.put.data.slice(0, 4)], [...applyLut(new Uint8ClampedArray([200, 140, 90, 255]), 1, 1, filmLut('matte'))], 'A film look alone still reads pixels.');
        const cube = formatCubeLut(createLut(([r, g, b]) => [b, g, r], { size: 2, title: 'My swap' }));
        const custom = await runtime.runLocalTool('image-filter', [image()], { preset: 'original', film: 'golden', lut: cube });
        assert.equal(custom.lut, 'My swap', 'A creator .cube wins over the film row.');
        assert.deepEqual([...h.calls.put.data.slice(0, 4)], [90, 140, 200, 255]);
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { film: 'golden', intensity: 0 })).lut, undefined, 'Intensity 0 applies nothing.');
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { preset: 'noir' })).lut, undefined);
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { film: 'vintage' }), /supported film/);
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { lut: 'LUT_1D_SIZE 4' }), /1D LUTs are not supported/);
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { film: 'golden', colorEngine: 'css' }), /need the pixel color engine/);
    }, { context: pixelContext() });
    await browserHarness(async () => {
        await assert.rejects(runtime.runLocalTool('image-filter', [image()], { film: 'golden' }), /cannot read image pixels/, 'A look is never silently dropped.');
    }, { context: pixelContext({ tainted: true }) });
});

test('Image Finish hands grade and LUT to a pixel processor in one pass and reports where it ran', async () => {
    const { gradePixels, resolveGrade } = await import('../src/color-grade.mjs');
    const { applyLut, filmLut } = await import('../src/lut.mjs');
    const { createGpuPixelProcessor } = await import('../src/gpu-pixels.mjs');
    await browserHarness(async h => {
        const runs = [];
        const fake = { backend: 'webgpu', run: async (data, width, height, options) => { runs.push({ width, height, ...options }); data[0] = 7; return data; } };
        const output = await runtime.runLocalTool('image-filter', [image()], { preset: 'cool', intensity: 50, film: 'matte', seed: 4 }, undefined, { pixels: fake });
        assert.equal(output.pixelBackend, 'webgpu');
        assert.equal(runs.length, 1, 'One call for the whole image.');
        assert.equal(runs[0].grade.temperature, resolveGrade('cool', 0.5).temperature);
        assert.equal(runs[0].lut, filmLut('matte'));
        assert.equal(runs[0].amount, 0.5);
        assert.equal(runs[0].seed, 4);
        assert.equal(h.calls.put.data[0], 7, 'The canvas receives what the processor wrote.');
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { preset: 'original' }, undefined, { pixels: fake })).pixelBackend, 'webgpu');
        assert.equal(runs.length, 1, 'original never calls the processor.');
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { preset: 'noir' })).pixelBackend, undefined, 'Without a processor nothing changes.');
        const onCpu = await createGpuPixelProcessor({ gpu: null });
        assert.equal((await runtime.runLocalTool('image-filter', [image()], { preset: 'warm', intensity: 80, film: 'golden' }, undefined, { pixels: onCpu })).pixelBackend, 'cpu');
        const expected = applyLut(gradePixels(new Uint8ClampedArray([200, 140, 90, 255]), 1, 1, resolveGrade('warm', 0.8)), 1, 1, filmLut('golden'), { amount: 0.8 });
        assert.deepEqual([...h.calls.put.data.slice(-4)], [...expected], 'The CPU fallback gives the plain path exactly.');
    }, { context: pixelContext() });
});

test('Image Finish falls back to the CSS filter on request or when pixels cannot be read', async () => {
    await browserHarness(async h => {
        const output = await runtime.runLocalTool('image-filter', [image()], { preset: 'noir', intensity: 50, colorEngine: 'css' });
        assert.equal(output.colorEngine, 'css');
        assert.ok(h.calls.filter.some(value => value.includes('grayscale(0.5)')));
        assert.equal(h.calls.reads, undefined, 'colorEngine: css never reads pixels.');
    }, { context: pixelContext() });
    await browserHarness(async h => {
        const output = await runtime.runLocalTool('image-filter', [image()], { preset: 'cool' });
        assert.equal(output.colorEngine, 'css');
        assert.ok(h.calls.cleared, 'The ungraded draw is cleared before the fallback.');
        assert.ok(h.calls.filter.some(value => value.includes('hue-rotate')));
    }, { context: pixelContext({ tainted: true }) });
});

test('a large Image Finish yields between bands and can be cancelled mid-grade', async () => {
    let released = 0;
    await browserHarness(async h => {
        const controller = new AbortController();
        const running = runtime.runLocalTool('image-filter', [image()], { preset: 'punchy' }, controller.signal);
        while (!h.calls.reads) await new Promise(resolve => setImmediate(resolve));
        controller.abort();
        await assert.rejects(running, { name: 'AbortError' });
        assert.equal(h.calls.put, undefined, 'A cancelled grade never reaches the canvas.');
        assert.equal(released, 1);
        assert.equal(h.canvas.width, 0);
    }, { context: pixelContext(), createImageBitmap: async () => ({ width: 2000, height: 1000, close() { released++; } }) });
});

test('Title Frame sets balanced lines at the largest size that fits, with optical tracking reset afterwards', async () => browserHarness(async h => {
    const spacing = [];
    Object.defineProperty(h.context, 'letterSpacing', { get: () => spacing.at(-1) ?? '0px', set: value => { if (value !== '0px' || spacing.length) spacing.push(value); } });
    const title = 'Your next big idea starts on this little canvas';
    const output = await runtime.runLocalTool('type-overlay', [image()], { title, fontSize: 48, color: '#ffffff', ink: 'exact' });
    const layout = fitTitle(title, { measure: (text, size) => Array.from(text).length * size * .6, width: 566, height: 266, maxSize: 48 });
    assert.deepEqual(output.lines, ['Your next big', 'idea starts on', 'this little canvas'], 'Greedy wrapping left “little canvas” short.');
    assert.deepEqual(output.lines, layout.lines);
    assert.deepEqual(h.calls.text.map(call => call[0]), output.lines);
    assert.ok(Math.abs(h.calls.text[1][2] - h.calls.text[0][2] - layout.lineHeight) < 1e-9, 'Optical leading.');
    assert.equal(h.context.font, '700 48px system-ui, -apple-system, sans-serif');
    assert.deepEqual(spacing, [`${layout.tracking}px`, '0px']);
    const tall = await runtime.runLocalTool('type-overlay', [image()], { title: Array(40).fill('tall').join(' '), fontSize: 240, ink: 'exact' });
    assert.equal(tall.lines.join(' ').split(' ').length, 40, 'Every word is kept when the title shrinks.');
}));

test('Title Frame position: auto avoids the subject, and a failing white title keeps its colour behind a scrim', async () => {
    const previous = globalThis.OffscreenCanvas;
    // Focus thumbnails (96 px) show a busy subject in the lower half; colour thumbnails (≤64 px) read as a bright sky.
    globalThis.OffscreenCanvas = class {
        constructor(width, height) { this.width = width; this.height = height; }
        getContext() {
            const thumb = this;
            return { drawImage() {}, getImageData(x, y, width, height) {
                const data = new Uint8ClampedArray(width * height * 4);
                for (let index = 0; index < width * height; index++) {
                    const row = Math.floor(index / width), focus = Math.max(thumb.width, thumb.height) > 64;
                    data.set(focus ? (row > height * .5 ? (index % 3 ? [236, 78, 52, 255] : [252, 214, 96, 255]) : [118, 124, 120, 255]) : (index % 3 ? [244, 246, 248, 255] : [226, 232, 238, 255]), index * 4);
                }
                return { data };
            } };
        }
    };
    const painted = []; let custom;
    try {
        await browserHarness(async h => {
            const auto = await runtime.runLocalTool('type-overlay', [image()], { title: 'Bright sky', color: '#ffffff', position: 'auto' });
            assert.equal(auto.placement.moved, true);
            assert.notEqual(auto.placement.position, 'bottom');
            assert.equal(Math.round(h.calls.text[0][2]), auto.placement.y);
            assert.ok(h.calls.text[0][2] + 64 * 1.2 <= 150, 'The title ends above the subject.');
            assert.equal(auto.ink, '#ffffff');
            assert.equal(auto.scrim.color, '#000000');
            assert.ok(painted.some(fill => fill === `rgba(0, 0, 0, ${auto.scrim.opacity})`), 'The scrim is painted behind the title.');
            assert.equal(custom.strokeStyle, 'rgba(0, 0, 0, .7)', 'White over the scrim keeps a dark halo.');
            const bottom = await runtime.runLocalTool('type-overlay', [image()], { title: 'Bright sky', color: '#ffffff' });
            assert.deepEqual([bottom.placement.position, bottom.placement.moved], ['bottom', false], 'The catalog default stays bottom.');
            await assert.rejects(runtime.runLocalTool('type-overlay', [image()], { position: 'left' }), /supported position/);
            await assert.rejects(runtime.runLocalTool('type-overlay', [image()], { scrim: 'always' }), /supported scrim/);
        }, { context: calls => (custom = {
            save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, fillRect() {}, roundRect() {}, fill() { painted.push(this.fillStyle); },
            drawImage(...args) { calls.draw.push(args); },
            measureText(text) { return { width: Array.from(text).length * Number(this.font?.match(/(\d+)px/)?.[1] || 10) * .6 }; },
            strokeText() {}, fillText(...args) { calls.text.push(args); },
        }) });
    } finally { if (previous === undefined) delete globalThis.OffscreenCanvas; else globalThis.OffscreenCanvas = previous; }
});

test('Title Frame safeZone keeps every fixed position clear of app overlays', async () => browserHarness(async h => {
    for (const preset of ['vertical', 'story', 'square']) for (const position of ['top', 'center', 'bottom', 'auto']) {
        const mark = h.calls.text.length, out = await runtime.runLocalTool('type-overlay', [image()], { title: 'Bright sky over the harbour', position, safeZone: preset });
        const { x, y, width, height } = out.placement;
        assert.ok(checkSafeZone([{ x: x / 600, y: y / 300, width: width / 600, height: height / 300 }], { preset, frame: out }).pass, `${preset} ${position}`);
        assert.ok(Math.abs(h.calls.text[mark][1] - (x + width / 2)) <= 1, 'Lines are centred on the clear part.');
    }
    await assert.rejects(runtime.runLocalTool('type-overlay', [image()], { safeZone: 'billboard' }), /supported safeZone/);
}));
