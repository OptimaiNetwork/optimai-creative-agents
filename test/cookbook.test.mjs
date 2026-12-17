import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { writeSplatFile } from '../src/splat.mjs';

// Runs every `js` block of docs/cookbook.md as its own module, with browser stand-ins, and checks
// each `console.log(…); // → expected` line against what the block printed. A snippet that drifts
// from the SDK fails here, not in a reader's app.

const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const pkg = JSON.parse(await read('package.json'));
const cookbook = await read('docs/cookbook.md');

/** `## n. Title` sections, each with its fenced `js` blocks (other languages are left alone). */
function cookbookRecipes(markdown) {
  return markdown.split(/^## /m).slice(1).filter(section => /^\d+\. /.test(section)).map(section => ({
    title: section.slice(0, section.indexOf('\n')).trim(),
    blocks: [...section.matchAll(/^```js\n([\s\S]*?)^```$/gm)].map(match => match[1]),
  }));
}

/** Package imports become file URLs from the exports map; anything else is refused. */
function linkBlock(source) {
  const imports = [...source.matchAll(/^import\s[^'"]*from\s+(['"])([^'"]+)\1;?$/gm)];
  assert.ok(imports.length, 'A recipe imports what it uses from the SDK.');
  return source.replace(/^(import\s[^'"]*from\s+)(['"])([^'"]+)\2/gm, (whole, head, quote, specifier) => {
    const match = /^@optimai\/creative-agents(\/[\w-]+)?$/.exec(specifier);
    assert.ok(match, `${specifier}: cookbook blocks import only the package's public subpaths.`);
    const target = pkg.exports[`.${match[1] ?? ''}`];
    assert.ok(target?.import, `${specifier} is not a public subpath in package.json.`);
    return `${head}${quote}${new URL(target.import, root).href}${quote}`;
  });
}

const expectations = source => source.split('\n').filter(line => /\bconsole\.log\(/.test(line)).map(line => {
  const expected = /\/\/ → (.+)$/.exec(line)?.[1];
  assert.ok(expected, `Every console.log in the cookbook says what it prints: ${line.trim()}`);
  return expected.trim().split(' or ');
});
const shown = value => typeof value === 'string' ? value : JSON.stringify(value);

// ---- Browser stand-ins ---------------------------------------------------------------------
/** A deterministic "photo": sky, sun and ground, so palettes and prints have real colour to work on. */
const scene = (u, v) => {
  const sun = Math.hypot(u - 0.7, (v - 0.3) * 0.75) < 0.12;
  if (sun) return [255, 168, 64];
  if (v > 0.65) { const stripe = Math.floor(u * 9 + v * 4) % 2; return stripe ? [46, 112, 64] : [86, 150, 78]; }
  return [Math.round(40 + 150 * v), Math.round(90 + 130 * v), Math.round(200 + 40 * v)];
};
const PROPERTIES = new Set(['then', 'font', 'fillStyle', 'strokeStyle', 'globalAlpha', 'globalCompositeOperation', 'textAlign', 'textBaseline', 'direction', 'filter', 'lineWidth', 'lineCap', 'lineJoin', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'letterSpacing', 'toJSON']);
function pixelCanvas() {
  const canvas = { width: 0, height: 0 };
  let pixels = new Uint8ClampedArray(0), size = '';
  const surface = () => { const key = `${canvas.width}x${canvas.height}`; if (key !== size) { size = key; pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4); } return pixels; };
  canvas.readPixel = (x, y) => { const data = surface(), at = (y * canvas.width + x) * 4; return [data[at], data[at + 1], data[at + 2]]; };
  const methods = {
    canvas,
    drawImage(source, ...args) {
      const width = source.videoWidth ?? source.width, height = source.videoHeight ?? source.height;
      const [sx, sy, sw, sh, dx, dy, dw, dh] = args.length === 8 ? args : args.length === 4 ? [0, 0, width, height, ...args] : [0, 0, width, height, args[0], args[1], width, height];
      const data = surface();
      for (let y = Math.max(0, Math.floor(dy)); y < Math.min(canvas.height, Math.ceil(dy + dh)); y++) for (let x = Math.max(0, Math.floor(dx)); x < Math.min(canvas.width, Math.ceil(dx + dw)); x++) {
        const u = sx + (x - dx + 0.5) / dw * sw, v = sy + (y - dy + 0.5) / dh * sh;
        const color = source.readPixel ? source.readPixel(Math.min(width - 1, Math.floor(u)), Math.min(height - 1, Math.floor(v))) : scene(u / width, v / height);
        data.set([...color, 255], (y * canvas.width + x) * 4);
      }
    },
    getImageData(x, y, width, height) {
      const data = surface(), out = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < height; row++) out.set(data.subarray(((y + row) * canvas.width + x) * 4, ((y + row) * canvas.width + x + width) * 4), row * width * 4);
      return { width, height, data: out };
    },
    putImageData(image, x, y) { const data = surface(); for (let row = 0; row < image.height; row++) data.set(image.data.subarray(row * image.width * 4, (row + 1) * image.width * 4), ((y + row) * canvas.width + x) * 4); },
    createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
    createLinearGradient() { return { addColorStop() {} }; },
    measureText(text) { return { width: text.length * Number(/(\d+)px/.exec(this.font ?? '')?.[1] ?? 10) * 0.6 }; },
  };
  const context = new Proxy(methods, {
    get: (target, key) => key in target ? target[key] : typeof key === 'string' && !PROPERTIES.has(key) ? () => {} : undefined,
    set: (target, key, value) => { target[key] = value; return true; },
  });
  canvas.getContext = kind => kind === '2d' ? context : null;
  canvas.toBlob = (callback, type = 'image/png') => callback(new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), `${canvas.width}x${canvas.height}`], { type }));
  return canvas;
}
const picture = name => new File([new Uint8Array([255, 216, 255, 224, 0, 16])], name, { type: 'image/jpeg' });
/** A 10-second, 120 BPM click track as a decoded AudioBuffer. */
function clickTrack(sampleRate = 22050, seconds = 10, bpm = 120) {
  const data = new Float32Array(sampleRate * seconds);
  for (let beat = 0; beat * 60 / bpm < seconds; beat++) {
    const start = Math.round(beat * 60 / bpm * sampleRate);
    for (let i = 0; i < 800 && start + i < data.length; i++) data[start + i] = Math.sin(i * 0.3) * Math.exp(-i / 150) * (0.5 + (i * 7919 % 13) / 13);
  }
  return { sampleRate, numberOfChannels: 1, length: data.length, duration: seconds, getChannelData: () => data };
}
/** A small coloured sphere of splats, written as a real .splat file. */
function splatScene(count = 2000) {
  const positions = new Float32Array(count * 3), scales = new Float32Array(count * 3).fill(0.03), rotations = new Float32Array(count * 4), colors = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const t = Math.acos(1 - 2 * (i + 0.5) / count), p = i * 2.399963;
    positions.set([Math.sin(t) * Math.cos(p), Math.cos(t), Math.sin(t) * Math.sin(p)], i * 3);
    rotations.set([1, 0, 0, 0], i * 4);
    colors.set([Math.round(128 + 120 * Math.cos(p)), Math.round(128 + 120 * Math.cos(t)), 200, 230], i * 4);
  }
  return writeSplatFile({ count, positions, scales, rotations, colors, format: 'splat', shade: 'gaussian', harmonics: 0 });
}
const STAND_INS = ['document', 'createImageBitmap', 'AudioContext', 'fetch'];
function installBrowser() {
  const previous = Object.fromEntries(STAND_INS.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const video = { videoWidth: 1920, videoHeight: 1080, currentTime: 1.5, duration: 4 };
  globalThis.document = {
    createElement(name) { assert.equal(name, 'canvas', 'Cookbook blocks create only canvases.'); return pixelCanvas(); },
    querySelector(selector) {
      if (selector.includes('webkitdirectory')) return { files: [picture('beach.jpg'), picture('harbour.jpg'), new File(['packing list'], 'notes.txt', { type: 'text/plain' }), picture('market.jpg')] };
      if (selector.startsWith('input')) return { files: [picture('photo.jpg')] };
      if (selector === 'video') return video;
      return {};
    },
  };
  globalThis.createImageBitmap = async source => {
    if (source instanceof Blob && !source.type.startsWith('image/')) throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
    return { width: 1600, height: 1200, close() {} };
  };
  globalThis.AudioContext = class { decodeAudioData() { return Promise.resolve(clickTrack()); } close() {} };
  globalThis.fetch = async url => {
    assert.match(String(url), /^\/scenes\/[\w-]+\.splat$/, 'Cookbook blocks fetch only their own site’s files.');
    return new Response(splatScene());
  };
  return () => { for (const [key, descriptor] of Object.entries(previous)) if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; };
}

async function runBlock(source) {
  expectations(source);
  const printed = [];
  globalThis.__cookbookConsole = { log: (...values) => printed.push(values.map(shown).join(' ')) };
  const restore = installBrowser();
  try { await import(`data:text/javascript;base64,${Buffer.from(`const console = globalThis.__cookbookConsole;\n${linkBlock(source)}`).toString('base64')}`); }
  finally { restore(); delete globalThis.__cookbookConsole; }
  return printed;
}

const recipes = cookbookRecipes(cookbook);

test('the cookbook has the eight recipes, each with runnable code that prints what it promises', () => {
  assert.deepEqual(recipes.map(recipe => recipe.title.replace(/^\d+\. /, '')), ['Riso poster from a photo', 'Beat-synced visualizer', 'Palette to CSS', 'Batch a folder', 'Remix link', 'Vertical reframe', 'Splat still', 'GPU grade with CPU fallback']);
  for (const recipe of recipes) {
    assert.ok(recipe.blocks.length, `${recipe.title} has a js block.`);
    for (const block of recipe.blocks) assert.ok(expectations(block).length, `${recipe.title}: every block checks at least one result.`);
  }
  for (const [index, recipe] of recipes.entries()) assert.ok(cookbook.includes(`(#${recipe.title.toLowerCase().replace(/[^\w\s-]/g, '').replace(/\s+/g, '-')})`), `The contents table links recipe ${index + 1}.`);
});

for (const recipe of recipes) {
  test(`cookbook: ${recipe.title}`, async () => {
    for (const [index, block] of recipe.blocks.entries()) {
      const printed = await runBlock(block), expected = expectations(block);
      assert.equal(printed.length, expected.length, `${recipe.title} block ${index + 1} printed ${printed.length} lines.`);
      printed.forEach((line, at) => assert.ok(expected[at].includes(line), `${recipe.title} block ${index + 1}: printed ${line}, the page says ${expected[at].join(' or ')}.`));
    }
  });
}

test('the stand-ins refuse what a cookbook block must not do', async () => {
  await assert.rejects(runBlock(`import { PRINT_INK } from '../src/print.mjs';\nconsole.log(PRINT_INK); // → #1f2433`), /public subpaths/);
  await assert.rejects(runBlock(`import { PRINT_INK } from '@optimai/creative-agents/not-a-subpath';\nconsole.log(PRINT_INK); // → x`), /not a public subpath/);
  await assert.rejects(runBlock(`import { PRINT_INK } from '@optimai/creative-agents/print';\nawait fetch('https://example.com/x.splat');`), /own site/);
  await assert.rejects(runBlock(`import { PRINT_INK } from '@optimai/creative-agents/print';\nconsole.log(PRINT_INK);`), /says what it prints/);
  assert.deepEqual(await runBlock(`import { PRINT_INK } from '@optimai/creative-agents/print';\nconsole.log(PRINT_INK, [1]); // → #1f2433 [1]`), ['#1f2433 [1]']);
  for (const key of STAND_INS.filter(key => key !== 'fetch')) assert.equal(globalThis[key], undefined, `${key} is restored after a block.`);
});

test('readers and AI agents can find the cookbook', async () => {
  for (const path of ['README.md', 'docs/README.md', 'CONTRIBUTING.md']) assert.ok((await read(path)).includes('cookbook.md'), `${path} links the cookbook.`);
  assert.match(await read('llms.txt'), /\[Cookbook\]\(docs\/cookbook\.md\)/);
  assert.ok(!(await read('llms-full.txt')).includes('<!-- docs/cookbook.md -->'), 'llms-full.txt links the cookbook rather than inlining it.');
});
