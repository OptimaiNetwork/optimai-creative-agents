import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { AGENT_CATALOG } from '../src/index.mjs';
import { PRINT_PAPER, RISO_INKS, printPixels, separateDuotone } from '../src/print.mjs';
import { FILM_LOOKS, applyLut, filmLut } from '../src/lut.mjs';
import { contrastRatio, parseHexColor, toOklab } from '../src/color.mjs';

// Every riso ink pair and film look is checked here automatically, so a new look needs no test of
// its own to be covered: add it to the table and these tests say what else it needs. CONTRIBUTING.md
// ("Add a look in 30 minutes") walks through it and shows where a look-specific test goes.

const declaration = async path => readFile(new URL(`../src/${path}`, import.meta.url), 'utf8');
const unionMembers = (source, type) => [...(new RegExp(`export type ${type} = ([^;]+);`).exec(source)?.[1] ?? '').matchAll(/'([^']+)'/g)].map(match => match[1]);
const oklabDistance = (a, b) => Math.hypot(...toOklab(a).map((value, index) => value - toOklab(b)[index]));
/** A 64 × 16 photo-like ramp: dark to light across, warm to cool down. */
function ramp(width = 64, height = 16) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const light = x / (width - 1), cool = y / (height - 1);
    rgba.set([255 * light * (1 - 0.4 * cool), 255 * light * 0.85, 255 * light * (0.6 + 0.4 * cool), 255], (y * width + x) * 4);
  }
  return { rgba, width, height };
}

test('every riso ink pair is offered by Print Shop, declared, distinct and readable on paper', async () => {
  const names = Object.keys(RISO_INKS), field = AGENT_CATALOG.find(agent => agent.id === 'print-shop').fields.find(field => field.id === 'inks');
  assert.deepEqual(field.options, names, 'Add a new pair to the Print Shop "inks" select in src/catalog.mjs, in the same order as RISO_INKS.');
  assert.deepEqual(unionMembers(await declaration('print.d.mts'), 'RisoInkPair'), names, 'Add the pair\'s name to the RisoInkPair type in src/print.d.mts.');
  for (const [name, inks] of Object.entries(RISO_INKS)) {
    assert.match(name, /^[a-z]+ \+ [a-z]+$/, `${name}: name a pair "first + second", in plain lowercase colour words.`);
    assert.ok(Object.isFrozen(inks) && inks.length === 2 && inks.every(ink => /^#[0-9a-f]{6}$/.test(ink)), `${name}: two lowercase #rrggbb inks, frozen.`);
    assert.ok(oklabDistance(...inks) > 0.15, `${name}: the two inks must look clearly different.`);
    assert.ok(Math.max(...inks.map(ink => contrastRatio(ink, PRINT_PAPER))) >= 3.5, `${name}: the darker ink needs at least 3.5:1 against the paper so a subject stays readable.`);
  }
});

test('every riso ink pair splits a photo between both inks and keeps the paper', () => {
  for (const [name, inks] of Object.entries(RISO_INKS)) {
    const { rgba, width, height } = ramp(), out = printPixels(rgba, width, height, { look: 'riso', inks: name, scale: 1, seed: 5 });
    const near = target => { const color = parseHexColor(target); let count = 0; for (let i = 0; i < out.length; i += 4) if (Math.abs(out[i] - color[0]) + Math.abs(out[i + 1] - color[1]) + Math.abs(out[i + 2] - color[2]) < 90) count++; return count; };
    for (const ink of inks) assert.ok(near(ink) > width * height * 0.02, `${name}: ${ink} prints somewhere on a photo.`);
    assert.ok(near(PRINT_PAPER) > width * height * 0.02, `${name}: highlights stay paper.`);
    const [a, b] = separateDuotone([30, 30, 30], ...inks);
    assert.ok(a + b > 0.8, `${name}: near-black takes ink.`);
  }
});

test('every film look is declared, accepted by Image Finish and keeps tonal order', async () => {
  const names = Object.keys(FILM_LOOKS);
  assert.deepEqual(unionMembers(await declaration('lut.d.mts'), 'FilmLook'), names, 'Add the look\'s key to the FilmLook type in src/lut.d.mts.');
  assert.ok((await declaration('browser-runtime.d.mts')).includes(`\`film\` (none, ${names.slice(0, -1).join(', ')} or ${names.at(-1)})`), 'List the look in runLocalTool\'s `film` comment in src/browser-runtime.d.mts.');
  assert.equal(new Set(names.map(name => FILM_LOOKS[name].title)).size, names.length, 'Every film look has its own title.');
  for (const [name, look] of Object.entries(FILM_LOOKS)) {
    assert.match(name, /^[a-z]+(?:-[a-z]+)*$/, `${name}: a lowercase, hyphenated key.`);
    assert.ok(Object.isFrozen(look) && look.title.trim(), `${name}: a frozen look with a title.`);
    assert.ok(look.black >= 0 && look.black < 0.15 && look.white > 0.85 && look.white <= 1, `${name}: black 0–0.15 and white 0.85–1 keep detail at both ends.`);
    const lut = filmLut(name);
    assert.equal(lut.size, 33);
    const grey = new Uint8ClampedArray(256 * 4);
    for (let v = 0; v < 256; v++) grey.set([v, v, v, 255], v * 4);
    applyLut(grey, 256, 1, lut);
    const luma = Array.from({ length: 256 }, (_, v) => 0.2126 * grey[v * 4] + 0.7152 * grey[v * 4 + 1] + 0.0722 * grey[v * 4 + 2]);
    for (let v = 8; v < 256; v += 8) assert.ok(luma[v] >= luma[v - 8] - 0.5, `${name}: a grey ramp stays in order (step ${v}).`);
    assert.ok(luma[255] - luma[0] > 160, `${name}: the look keeps most of the tonal range.`);
  }
});
