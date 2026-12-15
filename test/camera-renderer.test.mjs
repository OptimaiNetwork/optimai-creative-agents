import test from 'node:test';
import assert from 'node:assert/strict';
import { CAMERA_LOOK_BUDGET, CAMERA_LOOK_EFFECTS, applyCameraLook, cameraLookLut, cameraLookSteps, createCameraLookRenderer, drawCameraEffect } from '../src/camera-renderer.mjs';
import { applyLut } from '../src/lut.mjs';

// Real Chrome output of the CSS filters these looks replaced (ctx.filter on a 2D canvas, software raster, 2026-12-15):
// 16 greys and 32 seeded colours, as RGB triples, at strength 1 and 0.5.
const CHROME = {"src":[0,0,0,16,16,16,32,32,32,48,48,48,64,64,64,80,80,80,96,96,96,112,112,112,128,128,128,144,144,144,160,160,160,176,176,176,192,192,192,208,208,208,224,224,224,240,240,240,217,89,11,244,48,160,33,115,238,199,245,1,10,246,137,129,97,43,108,61,41,126,40,254,242,116,101,238,104,247,136,176,156,169,129,238,236,27,141,6,50,26,244,136,253,206,201,140,165,79,161,229,7,193,164,241,34,168,188,110,233,32,143,221,160,76,218,187,106,147,194,39,60,248,71,197,40,144,244,146,86,125,22,94,219,88,147,121,115,230,242,217,122,209,215,40],"film1":[0,0,0,7,5,4,26,24,22,45,43,39,65,63,58,85,81,75,105,100,93,124,119,111,143,137,127,163,156,146,183,175,162,203,195,181,221,213,199,241,232,216,254,251,234,255,255,247,181,107,57,196,86,137,79,118,175,233,248,102,108,228,157,124,103,66,93,66,49,115,65,172,218,145,124,223,143,208,171,185,162,183,154,201,180,64,117,14,36,21,239,175,223,231,220,172,152,101,137,171,48,139,208,242,116,195,198,144,181,67,120,219,179,122,231,206,149,177,195,99,140,233,125,157,69,117,230,171,126,94,36,70,194,118,140,141,133,184,250,239,172,230,226,118],"neon1":[0,0,0,0,0,0,14,14,14,33,33,33,52,52,52,71,71,71,90,90,90,109,109,109,128,128,128,146,146,146,165,165,165,184,184,184,203,203,203,222,222,222,241,241,241,255,255,255,255,46,0,255,0,255,0,126,255,181,255,0,0,255,54,177,86,0,168,34,0,211,0,255,255,71,28,255,36,255,87,201,144,215,102,255,255,0,244,0,54,0,255,85,255,234,220,46,255,30,255,255,0,255,95,255,0,158,215,0,255,0,244,255,154,0,255,196,0,108,241,0,0,255,0,255,0,250,255,122,0,249,0,162,255,27,195,113,97,255,255,235,0,236,253,0],"duotone1":[0,0,0,4,4,4,22,22,22,40,40,40,57,57,57,75,75,75,92,92,92,110,110,110,128,128,128,145,145,145,163,163,163,180,180,180,198,198,198,216,216,216,233,233,233,251,251,251,109,109,109,95,95,95,103,103,103,227,227,227,194,194,194,97,97,97,64,64,64,68,68,68,143,143,143,144,144,144,169,169,169,146,146,146,75,75,75,30,30,30,170,170,170,205,205,205,100,100,100,62,62,62,218,218,218,183,183,183,78,78,78,170,170,170,194,194,194,177,177,177,201,201,201,76,76,76,166,166,166,41,41,41,119,119,119,124,124,124,223,223,223,208,208,208],"film0.5":[0,0,0,11,11,10,29,28,27,47,46,42,65,62,59,82,80,77,100,97,94,118,115,111,136,133,127,154,150,143,171,167,160,188,184,177,206,202,194,224,219,210,242,237,227,255,255,244,197,98,34,219,66,147,57,116,204,216,246,53,61,236,147,126,99,55,100,62,44,119,53,210,229,129,112,229,123,225,154,180,158,175,141,217,206,45,127,10,43,23,241,155,236,218,210,155,157,90,147,198,27,164,186,241,75,182,193,126,204,50,129,220,169,99,224,196,127,162,194,70,101,239,98,175,54,129,237,158,105,109,29,81,205,103,141,131,123,205,251,227,146,220,220,79],"neon0.5":[0,0,0,5,5,5,23,23,23,40,40,40,58,58,58,75,75,75,93,93,93,110,110,110,128,128,128,145,145,145,162,162,162,180,180,180,197,197,197,215,215,215,232,232,232,250,250,250,255,69,0,255,2,210,0,120,255,191,255,0,0,255,98,150,92,0,135,48,11,166,5,255,255,95,67,255,72,255,113,187,150,191,117,255,255,0,189,0,51,7,255,112,255,219,209,97,215,56,207,255,0,255,132,255,0,164,201,56,255,0,190,255,157,1,249,191,41,129,216,0,0,255,0,255,0,193,255,134,23,182,0,124,255,59,169,118,106,255,255,226,50,222,233,0],"duotone0.5":[0,0,0,10,10,10,27,27,27,44,44,44,60,60,60,77,77,77,94,94,94,111,111,111,128,128,128,144,144,144,161,161,161,178,178,178,195,195,195,212,212,212,228,228,228,245,245,245,165,98,57,173,70,129,67,110,174,212,236,108,97,221,163,113,96,68,87,61,51,98,53,165,195,129,120,193,122,198,152,173,162,158,137,195,159,49,109,16,39,27,209,153,214,205,202,171,134,89,132,149,32,130,189,229,121,175,185,144,159,53,112,197,164,120,206,189,147,161,185,104,128,226,133,139,56,111,206,155,123,84,31,69,172,102,134,122,119,179,234,220,171,208,212,120]};
const rgba = rgb => { const out = new Uint8ClampedArray(rgb.length / 3 * 4); for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) out.set([rgb[i], rgb[i + 1], rgb[i + 2], 255], j); return out; };

test('Film, Neon and Duotone match the CSS filters they replace within two levels', () => {
  for (const key of Object.keys(CHROME).filter(k => k !== 'src')) {
    const effect = key.replace(/[\d.]+$/, ''), strength = Number(key.slice(effect.length)), out = applyCameraLook(rgba(CHROME.src), effect, strength);
    let worst = 0, total = 0;
    for (let i = 0, j = 0; i < CHROME[key].length; i += 3, j += 4) for (let c = 0; c < 3; c++) { const d = Math.abs(out[j + c] - CHROME[key][i + c]); worst = Math.max(worst, d); total += d; }
    assert.ok(worst <= 2, `${key}: worst ${worst} levels`);
    assert.ok(total / CHROME[key].length < 1, `${key}: mean ${total / CHROME[key].length}`);
  }
});

test('looks keep alpha, ignore other effects and do nothing at strength 0', () => {
  const px = new Uint8ClampedArray([10, 200, 90, 7, 250, 20, 30, 128]);
  assert.deepEqual([...applyCameraLook(new Uint8ClampedArray(px), 'neon', 1)].filter((_, i) => i % 4 === 3), [7, 128]);
  for (const [effect, strength] of [['prism', 1], ['clean', 1], ['halo', 1], ['film', 0], ['neon', -3], ['duotone', Number.NaN]]) {
    assert.deepEqual(applyCameraLook(new Uint8ClampedArray(px), effect, strength), px, `${effect} ${strength}`);
    assert.equal(cameraLookSteps(effect, strength).length, 0); assert.equal(cameraLookLut(effect, strength), null);
  }
  assert.deepEqual(CAMERA_LOOK_EFFECTS, ['film', 'neon', 'duotone']);
  assert.ok(Object.isFrozen(cameraLookSteps('film', 1)) && Object.isFrozen(cameraLookSteps('film', 1)[0]));
  assert.throws(() => applyCameraLook([1, 2, 3, 4], 'film', 1), /RGBA/);
  // Full duotone is grey; Neon at strength 1 pushes saturation 2.4× and clamps.
  const grey = applyCameraLook(new Uint8ClampedArray([200, 40, 90, 255]), 'duotone', 1); assert.ok(grey[0] === grey[1] && grey[1] === grey[2]);
  const neon = applyCameraLook(new Uint8ClampedArray([200, 40, 90, 255]), 'neon', 1); assert.equal(neon[0], 255);
});

test('the LUT for the graphics card stays close to the exact look and is cached', () => {
  const px = new Uint8ClampedArray(4 * 4096); let seed = 3;
  for (let i = 0; i < px.length; i++) px[i] = i % 4 === 3 ? 255 : (seed = (seed * 1664525 + 1013904223) >>> 0) >>> 24;
  for (const effect of CAMERA_LOOK_EFFECTS) for (const strength of [1, .55, .2]) {
    const lut = cameraLookLut(effect, strength), exact = applyCameraLook(new Uint8ClampedArray(px), effect, strength), baked = applyLut(new Uint8ClampedArray(px), 64, 64, lut);
    let worst = 0, total = 0; for (let i = 0; i < px.length; i++) { const d = Math.abs(exact[i] - baked[i]); worst = Math.max(worst, d); total += d; }
    // Neon's clamps bend inside a 33³ cell: a few channels land up to 6 levels off, the mean stays far under one level.
    assert.ok(worst <= (effect === 'neon' ? 6 : 2), `${effect} ${strength}: worst ${worst}`);
    assert.ok(total / px.length < .2, `${effect} ${strength}: mean ${total / px.length}`);
    assert.equal(lut.size, 33); assert.equal(cameraLookLut(effect, strength + .001), lut, 'Strengths within 1/100 share one LUT.');
  }
  assert.equal(cameraLookLut('neon', .3, { size: 17 }).size, 17);
});

// A 2D canvas that samples nearest, so pixels can be followed through drawImage, getImageData and putImageData.
function canvas2d(width, height, log = []) {
  const canvas = { width, height, image: new Uint8ClampedArray(width * height * 4) };
  const ctx = {
    canvas, globalAlpha: 1, globalCompositeOperation: 'source-over', fillStyle: '',
    set filter(value) { log.push(['filter', value]); }, get filter() { return 'none'; },
    save() {}, restore() {}, translate() {}, scale() {}, clearRect() {}, fillRect() { log.push(['fillRect', canvas]); },
    createLinearGradient: () => ({ addColorStop() {} }), createRadialGradient: () => ({ addColorStop() {} }),
    drawImage(from, x, y, w, h) {
      log.push(['drawImage', from, canvas, w, h]);
      const out = new Uint8ClampedArray(canvas.width * canvas.height * 4);
      for (let j = 0; j < canvas.height; j++) for (let i = 0; i < canvas.width; i++) { const s = (Math.floor(j * from.height / canvas.height) * from.width + Math.floor(i * from.width / canvas.width)) * 4; out.set(from.image.subarray(s, s + 4), (j * canvas.width + i) * 4); }
      canvas.image = out;
    },
    getImageData(x, y, w, h) { log.push(['getImageData', canvas, w, h]); return { data: new Uint8ClampedArray(canvas.image), width: w, height: h }; },
    putImageData(image) { canvas.image = new Uint8ClampedArray(image.data); },
  };
  canvas.getContext = () => ctx;
  return canvas;
}
const photo = (width, height) => { const c = canvas2d(width, height); for (let i = 0; i < c.image.length; i++) c.image[i] = i % 4 === 3 ? 255 : (i * 37) % 256; return c; };
function withOffscreen(log, run) {
  const old = globalThis.OffscreenCanvas;
  globalThis.OffscreenCanvas = function (w, h) { return canvas2d(w, h, log); };
  try { return run(); } finally { if (old) globalThis.OffscreenCanvas = old; else delete globalThis.OffscreenCanvas; }
}

test('drawCameraEffect never uses ctx.filter and colours a downscaled frame within the budget', () => withOffscreen([], () => {
  for (const effect of ['clean', 'neon', 'prism', 'duotone', 'film', 'halo']) {
    const log = [], shown = canvas2d(128, 72, log), source = photo(64, 36);
    globalThis.OffscreenCanvas = function (w, h) { return canvas2d(w, h, log); };
    drawCameraEffect(shown.getContext(), source, effect, .8, false, 1, { budget: 64 * 36 });
    assert.equal(log.filter(([kind]) => kind === 'filter').length, 0, `${effect} sets no CSS filter`);
    const reads = log.filter(([kind]) => kind === 'getImageData');
    if (!CAMERA_LOOK_EFFECTS.includes(effect)) { assert.equal(reads.length, 0, `${effect} reads no pixels`); continue; }
    assert.equal(reads.length, 1); assert.notEqual(reads[0][1], shown, 'The look is read from the scratch frame, not the shown canvas.');
    assert.deepEqual([reads[0][2], reads[0][3]], [64, 36], 'The scratch frame fits the budget.');
    const back = log.find(([kind, from, to]) => kind === 'drawImage' && to === shown);
    assert.deepEqual([back[3], back[4]], [128, 72], 'It is drawn back at full size.');
  }
  // Within the budget the frame keeps its size; the pixels are exactly the CPU look.
  const shown = canvas2d(32, 18), source = photo(32, 18);
  drawCameraEffect(shown.getContext(), source, 'duotone', 1, false, 0);
  assert.deepEqual(shown.image.subarray(0, 64), applyCameraLook(new Uint8ClampedArray(source.image), 'duotone', 1).subarray(0, 64));
  assert.equal(CAMERA_LOOK_BUDGET, 640 * 360);
}));

test('the look renderer puts the LUT on a WebGPU processor and stays exact on the CPU', () => withOffscreen([], async () => {
  const calls = [];
  const gpu = { backend: 'webgpu', async frame(from, { target, lut }) { calls.push(lut); target.width = from.width; target.height = from.height; target.image = applyLut(new Uint8ClampedArray(from.image), from.width, from.height, lut); return { backend: 'webgpu', width: from.width, height: from.height }; } };
  const source = photo(48, 27), onCard = canvas2d(48, 27), renderer = createCameraLookRenderer({ pixels: gpu });
  assert.equal(renderer.backend, 'webgpu');
  assert.deepEqual(await renderer.draw(onCard.getContext(), source, 'film', .7, false, 0), { backend: 'webgpu' });
  assert.equal(calls.length, 1); assert.equal(calls[0], cameraLookLut('film', .7));
  const exact = applyCameraLook(new Uint8ClampedArray(source.image), 'film', .7);
  // Film's vignette and grain are drawn on top, so compare the untouched centre against the exact look.
  let worst = 0; for (let i = (13 * 48 + 20) * 4, n = 0; n < 8 * 4; i++, n++) if (i % 4 !== 3) worst = Math.max(worst, Math.abs(onCard.image[i] - exact[i]));
  assert.ok(worst <= 2, `worst ${worst}`);
  // Clean needs no LUT; a CPU processor (or none) takes the exact path without calling frame.
  assert.deepEqual(await renderer.draw(canvas2d(48, 27).getContext(), source, 'clean', 1, false, 0), { backend: 'cpu' });
  for (const pixels of [null, { backend: 'cpu', frame: () => assert.fail('CPU looks do not go through frame') }]) {
    const cpu = canvas2d(48, 27), r = createCameraLookRenderer({ pixels });
    assert.equal(r.backend, 'cpu'); assert.deepEqual(await r.draw(cpu.getContext(), source, 'duotone', 1, false, 0), { backend: 'cpu' });
  }
  assert.equal(calls.length, 1);
}));
