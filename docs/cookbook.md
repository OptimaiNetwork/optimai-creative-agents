# Cookbook

Eight short recipes for things creators ask for, each built from the SDK's public subpaths. Copy a block into a browser module (`<script type="module">`) or a bundled app, then change the settings.

These snippets can't quietly go stale. `test/cookbook.test.mjs` runs every `js` block on this page in Node, with the same canvas, picture and audio stand-ins the other tests use, and checks each `// →` comment against what the block actually printed. A block that drifts from the SDK fails the build.

Every block reads its input the way a page would: a picture or song from `<input type="file">`, a folder from `<input type="file" webkitdirectory>`, a `<video>` on the page, or a file served by your own site. Nothing leaves the device.

| Recipe | Subpaths |
| --- | --- |
| [1. Riso poster from a photo](#1-riso-poster-from-a-photo) | `canvas-lab`, `print` |
| [2. Beat-synced visualizer](#2-beat-synced-visualizer) | `offline-analyser`, `beat-tracker` |
| [3. Palette to CSS](#3-palette-to-css) | `palette` |
| [4. Batch a folder](#4-batch-a-folder) | `batch` |
| [5. Remix link](#5-remix-link) | `run-record`, `canvas-lab` |
| [6. Vertical reframe](#6-vertical-reframe) | `reframe` |
| [7. Splat still](#7-splat-still) | `splat` |
| [8. GPU grade with CPU fallback](#8-gpu-grade-with-cpu-fallback) | `gpu-pixels`, `lut` |

## 1. Riso poster from a photo

Print Shop's riso duotone, run by the same engine Studio uses. The seed brings back the exact same grain.

```js
import { CANVAS_LAB_AGENTS, canvasLabRecipeSettings, runCanvasLab } from '@optimai/creative-agents/canvas-lab';

const [photo] = document.querySelector('input[type=file]').files;
const settings = canvasLabRecipeSettings('print-shop', { look: 'riso duotone', inks: 'orange + teal', ratio: '4:5', seed: 7 });
const poster = await runCanvasLab(CANVAS_LAB_AGENTS['print-shop'], [photo], settings);

console.log(poster.width, poster.height); // → 1200 1500
console.log(poster.print.inks); // → ["#ff6c2f","#00838a"]
```

`poster.blob` is the PNG. To print pixels you already have (a frame, a generated image), call `printPixels` on them directly:

```js
import { printPixels, RISO_INKS } from '@optimai/creative-agents/print';

const canvas = document.createElement('canvas');
canvas.width = 480; canvas.height = 600;
const ctx = canvas.getContext('2d');
ctx.drawImage(document.querySelector('video'), 0, 0, canvas.width, canvas.height);

const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
printPixels(frame.data, frame.width, frame.height, { look: 'riso', scale: 4, inks: RISO_INKS['red + black'] }, frame.data);
ctx.putImageData(frame, 0, 0);

console.log(frame.data.length === 480 * 600 * 4); // → true
```

## 2. Beat-synced visualizer

Read a song's beats offline, sample them at 60 Hz and draw at 30 fps, which is what keeps fast songs at full tempo. For a song that is playing, pass an `AnalyserNode` to `createAnalyserPump` instead and call `pump.start(() => audioElement.currentTime * 1000)`.

```js
import { createOfflineAnalyser } from '@optimai/creative-agents/offline-analyser';
import { createAnalyserPump, createBeatTracker } from '@optimai/creative-agents/beat-tracker';

const [song] = document.querySelector('input[type=file]').files;
const audio = await new AudioContext().decodeAudioData(await song.arrayBuffer());
const analyser = createOfflineAnalyser(audio, { smoothingTimeConstant: 0 });
const tracker = createBeatTracker({ sampleRate: audio.sampleRate, fftSize: analyser.fftSize });
const pump = createAnalyserPump(analyser, tracker);

const canvas = document.createElement('canvas');
canvas.width = canvas.height = 512;
const ctx = canvas.getContext('2d');
let drawn = 0;
for (let tick = 0; tick < audio.duration * 60; tick++) {
  pump.sample(tick * 1000 / 60);
  if (tick % 2) continue; // sample at 60 Hz, draw at 30 fps
  const frame = pump.take();
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, 512, 512);
  ctx.fillStyle = frame.beat ? '#ffd100' : '#e8e8e8';
  ctx.beginPath();
  ctx.arc(256, 256, 96 + 64 * frame.pulse, 0, Math.PI * 2); // pulse is 0 under reduced motion
  ctx.fill();
  drawn++;
}

console.log(Math.round(tracker.bpm)); // → 120
console.log(drawn); // → 300
```

The pulse is flash-limited to three a second, and `createBeatTracker({ reducedMotion: true })` keeps the tempo while turning the pulse off.

## 3. Palette to CSS

Pull named OKLCH swatches from a photo and hand them to a stylesheet. `paletteFiles` gives the same palette as JSON, Adobe `.ase` or a GIMP `.gpl`.

```js
import { palettePixelSize, paletteCss, pullPalette } from '@optimai/creative-agents/palette';

const [photo] = document.querySelector('input[type=file]').files;
const bitmap = await createImageBitmap(photo);
const { width, height } = palettePixelSize(bitmap.width, bitmap.height);
const canvas = document.createElement('canvas');
canvas.width = width; canvas.height = height;
const ctx = canvas.getContext('2d');
ctx.drawImage(bitmap, 0, 0, width, height);

const palette = pullPalette(ctx.getImageData(0, 0, width, height).data, width, height, { count: 5, sort: 'by lightness' });
const css = paletteCss(palette, { prefix: 'brand' });

console.log(palette.colors.length); // → 5
console.log(css.includes('--brand-1: #')); // → true
console.log(Object.keys(palette.roles).join(' ')); // → background text accent
```

## 4. Batch a folder

One recipe over a whole folder, two pictures at a time, saved as one ZIP with a `manifest.json` of run records. A file that can't be read is reported and the rest carry on.

```js
import { createBatchZip, runRecipeBatch } from '@optimai/creative-agents/batch';

const folder = [...document.querySelector('input[webkitdirectory]').files];
const status = document.querySelector('#status');
const batch = await runRecipeBatch({ templateId: 'print-shop', values: { look: 'halftone dots', scale: 4 } }, folder, {
  concurrency: 2,
  onProgress: event => { status.textContent = event.message; },
});
const zip = await createBatchZip(batch, { folder: 'halftone' });

console.log(batch.made, batch.failed); // → 3 1
console.log(batch.results.find(result => !result.ok).code); // → unreadable
console.log(zip.type); // → application/zip
```

Save `zip` with `URL.createObjectURL` and a download link. Source file names stay out of the manifest unless you pass `sourceNames: true`.

## 5. Remix link

Share exact settings, never pictures, as a short URL-safe token. The receiver re-validates every value on the way in.

```js
import { decodeRecipeLink, encodeRecipeLink } from '@optimai/creative-agents/run-record';
import { CANVAS_LAB_AGENTS, canvasLabRecipeSettings } from '@optimai/creative-agents/canvas-lab';

const token = await encodeRecipeLink({ templateId: 'glitch-cut', values: { effect: 'colour trails', amount: 60, seed: 42 } });
const shared = `https://example.com/remix?recipe=${token}`;

// On the page that opens the link:
const link = await decodeRecipeLink(new URL(shared).searchParams.get('recipe'));
const settings = canvasLabRecipeSettings(link.templateId, link.values);

console.log(link.templateId, link.values.seed); // → glitch-cut 42
console.log(CANVAS_LAB_AGENTS[link.templateId], settings.effect); // → glitch trails
console.log(token.length <= 2048, link.dropped.length); // → true 0
```

Free-text settings such as a title ride along only with `encodeRecipeLink(recipe, { includeText: true })`.

## 6. Vertical reframe

Turn a wide clip into 9:16 that follows the subject. Here the subject comes from face boxes your detector already found, five a second; `planVideoReframe(video)` samples a `<video>` itself when you have no detector.

```js
import { drawReframedFrame, planReframe, reframeOutputSize, reframeWindowAt } from '@optimai/creative-agents/reframe';

const faces = Array.from({ length: 20 }, (_, index) => [{ x: 300 + index * 40, y: 300, width: 220, height: 220 }]);
const plan = planReframe(faces.map((boxes, index) => ({ time: index / 5, faces: boxes })), { aspect: '9:16', sourceWidth: 1920, sourceHeight: 1080 });
const size = reframeOutputSize(1920, 1080, '9:16');

const video = document.querySelector('video');
const canvas = document.createElement('canvas');
canvas.width = size.width; canvas.height = size.height;
const crop = reframeWindowAt(plan, video.currentTime);
drawReframedFrame(canvas.getContext('2d'), video, crop);

console.log(size.width, size.height, plan.shots); // → 608 1080 1
console.log(crop.x > 0 && crop.x + crop.width <= 1920); // → true
```

Call `reframeWindowAt` for each frame you export; it never blends across a cut.

## 7. Splat still

Render a Gaussian splat capture (`.ply` or `.splat`) to a still on the CPU, with no WebGL. Large captures are reduced to the preview budget first.

```js
import { SPLAT_VIEWS, drawSplatPreview, prepareSplatPreview } from '@optimai/creative-agents/splat';

const bytes = await (await fetch('/scenes/garden.splat')).arrayBuffer();
const preview = prepareSplatPreview(bytes);
const canvas = document.createElement('canvas');
canvas.width = 960; canvas.height = 540;
const { drawn } = drawSplatPreview(canvas, preview, { ...SPLAT_VIEWS.front, background: '#101312' });

console.log(preview.format, preview.shown); // → splat 2000
console.log(drawn > 0); // → true
```

## 8. GPU grade with CPU fallback

One processor for grade, LUT and print looks. It runs on WebGPU when the device has it and on the CPU functions when it doesn't, with the same result to within one level per channel. Check `pixels.reason` to tell people why it is on the CPU.

```js
import { createGpuPixelProcessor } from '@optimai/creative-agents/gpu-pixels';
import { filmLut } from '@optimai/creative-agents/lut';

const pixels = await createGpuPixelProcessor();
const [photo] = document.querySelector('input[type=file]').files;
const bitmap = await createImageBitmap(photo);
const canvas = document.createElement('canvas');
canvas.width = bitmap.width; canvas.height = bitmap.height;
const ctx = canvas.getContext('2d');
ctx.drawImage(bitmap, 0, 0);

const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
await pixels.run(image.data, image.width, image.height, { grade: 'warm', lut: filmLut('golden'), amount: 0.8 });
ctx.putImageData(image, 0, 0);

console.log(pixels.backend); // → webgpu or cpu
pixels.destroy();
```

For a camera or video, `pixels.frame(video, { target: canvas, grade: 'warm', print: 'riso' })` draws each frame without reading it back on WebGPU.

## Add your own

Recipes here are code, not catalog entries. To add a new look that every host picks up, follow [Add a look in 30 minutes](../CONTRIBUTING.md#add-a-look-in-30-minutes). To propose a new recipe for this page, open an issue with the "New look" or "Proposal" template.
