import assert from 'node:assert/strict';
import test from 'node:test';
import { contrastRatio } from '../src/color.mjs';
import {
  checkInkVision, checkPaletteDistinct, COLOR_VISION_GROUPS, COLOR_VISION_LIMITS, COLOR_VISION_TYPES, colorVisionFilter, colorVisionMatrix,
  describeColorVision, simulateColor, simulateColorVision,
} from '../src/color-vision.mjs';
import { buildPalette } from '../src/palette.mjs';

const near = (actual, expected, tolerance, message) => actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) <= tolerance, `${message}: ${value} vs ${expected[index]}`));

test('matrices are the published ones, keep greys grey at every severity and interpolate between the tenths', () => {
  assert.deepEqual([...colorVisionMatrix('protan')], [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998]);
  assert.deepEqual([...colorVisionMatrix('deutan')], [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881]);
  assert.deepEqual([...colorVisionMatrix('tritan')], [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039]);
  near(colorVisionMatrix('deutan', 0.5), [0.547494, 0.607765, -0.155259, 0.181692, 0.781742, 0.036566, -0.01041, 0.027275, 0.983136], 1e-12, 'a published tenth');
  for (const type of COLOR_VISION_TYPES) {
    assert.deepEqual([...colorVisionMatrix(type, 0)], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
    // A mistyped table entry would break a row sum: every published row keeps white white.
    for (let step = 0; step <= 40; step++) { const m = colorVisionMatrix(type, step / 40); for (const row of [0, 3, 6]) assert.ok(Math.abs(m[row] + m[row + 1] + m[row + 2] - 1) < 3e-6, `${type} ${step / 40}`); }
    const [low, middle, high] = [0.6, 0.65, 0.7].map(severity => colorVisionMatrix(type, severity));
    near(middle, low.map((value, index) => (value + high[index]) / 2), 1e-9, 'halfway');
  }
  assert.throws(() => colorVisionMatrix('red'), /protan, deutan, tritan/);
  for (const severity of [-0.1, 1.1, NaN, '1']) assert.throws(() => colorVisionMatrix('protan', severity), /Severity/);
  const values = colorVisionFilter('tritan').split(' ').map(Number);
  assert.equal(values.length, 20);
  assert.deepEqual([values[0], values[6], values[12], values[18], values[4], values[19]], [1.255528, 0.930809, 0.3039, 1, 0, 0]);
});

test('pixels are simulated in linear light: greys and alpha stay, severity 0 changes nothing, and `out` can be the input', () => {
  const greys = Uint8ClampedArray.from({ length: 256 * 4 }, (_, index) => (index % 4 === 3 ? 255 - (index >> 2) : index >> 2));
  const colors = Uint8ClampedArray.from({ length: 4096 * 4 }, (_, index) => { const n = index >> 2; return [(n & 15) * 17, ((n >> 4) & 15) * 17, (n >> 8) * 17, 200][index % 4]; });
  for (const type of COLOR_VISION_TYPES) {
    assert.deepEqual(simulateColorVision(greys, { type }), greys);
    assert.deepEqual(simulateColorVision(colors, { type, severity: 0 }), colors);
    const copy = colors.slice(), result = simulateColorVision(copy, { type, out: copy });
    assert.equal(result, copy);
    assert.deepEqual(copy, simulateColorVision(colors, { type }), 'in place gives the same bytes');
    // The same matrix worked out in floating point, channel by channel.
    const m = colorVisionMatrix(type), linear = v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4), encode = v => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    for (let at = 0; at < colors.length; at += 4) {
      const rgb = [0, 1, 2].map(channel => linear(colors[at + channel]));
      near([...copy.subarray(at, at + 3)], [0, 3, 6].map(row => encode(Math.min(1, Math.max(0, m[row] * rgb[0] + m[row + 1] * rgb[1] + m[row + 2] * rgb[2])))), 0.6, `${type} ${colors.subarray(at, at + 3)}`);
    }
  }
  assert.equal(simulateColor('#f00', { type: 'deutan' }), '#a39000', 'red reads as olive');
  assert.equal(simulateColor([255, 0, 0], { type: 'deutan' }), '#a39000');
  assert.throws(() => simulateColorVision(greys, {}), /colour vision type/);
  assert.throws(() => simulateColorVision([1, 2, 3, 4], { type: 'protan' }), /RGBA bytes/);
  assert.throws(() => simulateColorVision(new Uint8Array(6), { type: 'protan' }), /RGBA bytes/);
  assert.throws(() => simulateColorVision(greys, { type: 'protan', out: new Uint8Array(4) }), /`out`/);
});

test('a palette check finds the pairs that need full colour vision, and only those', () => {
  const result = checkPaletteDistinct(['#d62728', '#2ca02c', '#1f2433']);
  assert.equal(result.distinct, false);
  assert.deepEqual(result.collisions.map(({ type, a, b, colors }) => [type, a, b, colors]), [['deutan', 0, 1, ['#d62728', '#2ca02c']]]);
  const [red] = result.collisions;
  assert.ok(red.distance < COLOR_VISION_LIMITS.minDistance && red.normal > 0.3);
  assert.ok([result, result.collisions, red, red.colors, result.alike].every(Object.isFrozen));
  // The Okabe–Ito palette was designed to survive all three types.
  const okabeIto = ['#000000', '#e69f00', '#56b4e9', '#009e73', '#f0e442', '#0072b2', '#d55e00', '#cc79a7'];
  assert.deepEqual(checkPaletteDistinct(okabeIto), { distinct: true, collisions: [], alike: [] });
  const blueYellow = checkPaletteDistinct(['#ffd43b', '#ffc9c9']);
  assert.deepEqual(blueYellow.collisions.map(pair => pair.type), ['tritan']);
  assert.equal(checkPaletteDistinct(['#ffd43b', '#ffc9c9'], { types: ['protan', 'deutan'] }).distinct, true);
  assert.equal(checkPaletteDistinct(['#d62728', '#2ca02c'], { severity: 0 }).distinct, true);
  const twins = checkPaletteDistinct(['#808080', '#828282']);
  assert.deepEqual([twins.distinct, twins.alike.length, twins.collisions.length], [true, 1, 0], 'near-identical colors are alike for everyone, not a colour-vision problem');
  assert.deepEqual(checkPaletteDistinct(buildPalette(['#d62728', '#2ca02c']).colors).collisions.length, 1, 'takes palette swatches');
  assert.throws(() => checkPaletteDistinct([]), /1 to 32/);
  assert.throws(() => checkPaletteDistinct(['red']), /hex color/);
  assert.throws(() => checkPaletteDistinct(['#fff'], { types: [] }), /types/);
  assert.throws(() => checkPaletteDistinct(['#fff'], { minDistance: 0 }), /minDistance/);
});

test('an ink check warns only when a title that reads stops reading with a colour vision deficiency', () => {
  const deepRed = checkInkVision('#d00000', ['#000000']);
  assert.ok(contrastRatio('#d00000', '#000000') >= 3, 'passes for full colour vision');
  assert.deepEqual(deepRed.lost.map(({ type, surface }) => [type, surface]), [['protan', '#000000']], 'red goes dark without the red cones');
  assert.ok(deepRed.lost[0].contrast < 3 && deepRed.lost[0].normal >= 3);
  const borderline = checkInkVision('#000000', ['#d62728']);
  assert.ok(contrastRatio(simulateColor('#000', { type: 'protan' }), simulateColor('#d62728', { type: 'protan' })) < 3 && borderline.safe, 'black on red at 2.9:1 is borderline, not a warning');
  const hueOnly = checkInkVision('#e03131', [{ color: '#2f9e44' }]);
  assert.ok(contrastRatio('#e03131', '#2f9e44') < 1.5, 'set apart by hue alone');
  assert.deepEqual(hueOnly.lost.map(entry => entry.type), ['protan', 'deutan']);
  assert.equal(checkInkVision('#ffffff', ['#000000', '#1f2433']).safe, true);
  assert.equal(checkInkVision('#777777', ['#808080']).safe, true, 'a title nobody can read is a contrast problem, not reported here');
  assert.equal(checkInkVision('#d00000', '#000000', { types: ['tritan'] }).safe, true);
  assert.equal(checkInkVision('#d00000', [0, 0, 0]).safe, false, 'one [r, g, b] surface');
  assert.throws(() => checkInkVision('#fff', []), /1 and 64/);
  assert.throws(() => checkInkVision('#fff', ['#000'], { minContrast: 0 }), /minContrast/);
});

test('results read as one plain sentence', () => {
  assert.deepEqual(COLOR_VISION_GROUPS, { protan: 'red-green', deutan: 'red-green', tritan: 'blue-yellow' });
  assert.equal(describeColorVision(checkPaletteDistinct(['#000', '#fff'])), 'These colors stay distinct with red-green and blue-yellow color blindness.');
  assert.match(describeColorVision(checkPaletteDistinct(['#d62728', '#2ca02c']), { names: ['red', 'green'] }), /^red \(#d62728\) and green \(#2ca02c\) look alike with red-green color blindness\./);
  assert.match(describeColorVision(checkPaletteDistinct(['#808080', '#828282'])), /^No two colors here need full color vision/);
  const many = checkPaletteDistinct(['#d62728', '#2ca02c', '#ffd43b', '#ffc9c9']);
  assert.match(describeColorVision(many), / look alike with (red-green|blue-yellow) color blindness, and 1 more pair is hard to tell apart\./);
  assert.match(describeColorVision(checkInkVision('#fff', '#000')), /reads as well/);
  assert.match(describeColorVision(checkInkVision('#e03131', '#2f9e44')), /^This title is hard to read with red-green color blindness\. Try a lighter or darker ink\.$/);
  assert.throws(() => describeColorVision({}), /result/);
});
