# Runtimes and model setup

Choose the runtime for the result you need. The canvas SDK runs without a model or external dependency. Vision, tracking and browser writing use reviewed optional model runtimes; built-in browser writing uses the model a desktop browser already ships. Interactive scenes and avatars use the shared Three.js engine. Node writing uses your own installed Ollama service. Guided recipes prepare direction for a separate host workflow.

The examples below use relative imports from an entry file at the cloned repository root. An application can bundle these source modules or use the exported package entry points through a local source dependency; the package is not distributed on npm yet. For a working model-free browser workspace, see [examples/browser](../examples/browser/README.md).

| Runtime | Setup | Output |
| --- | --- | --- |
| [Canvas](#canvas-processing) | Local browser; no model or dependency install | PNG images and design artboards |
| [Browser writing](#browser-writing) | WebGPU, pinned WebLLM dependency, local worker and selected-agent model setup | Validated written documents |
| [Built-in browser writing](#built-in-browser-writing) | A desktop Chrome or Edge with a built-in language model; no dependency, worker or SDK download | Validated written documents |
| [Browser vision](#browser-vision) | Pinned MediaPipe dependency, local WASM/worker and selected-agent model setup | Person cutout PNGs, pose or face landmarks, tap-to-select masks |
| [Interactive 3D](#interactive-3d-scenes) | Optional pinned Three.js; browser WebGL | Real scene preview, PNG and scene recipe |
| [Camera and avatar](#camera-effects-and-face-driven-avatars) | Explicit camera permission; optional pinned face tracking worker | Canvas filters and original avatar rendering |
| [Local Ollama](#local-ollama-writing) | Already running local service and installed eligible model | Validated written documents |
| [MCP](./mcp.md) | Node stdio adapter; Ollama only for explicit writing runs | Prepared recipes or local written results |

## Canvas processing

Import the dependency-free engine from a local web page or bundler. Package consumers can import `@optimai/creative-agents/browser-runtime`; direct browser imports use `./src/browser-runtime.mjs`. No Studio account, credential, host application or network service is needed. The module does not touch browser APIs until you run an operation, so its pure size and validation helpers can also run in Node.

```js
import { runLocalTool, validateLocalImageFile } from './src/browser-runtime.mjs';

// Obtain this File from an <input type="file"> or a local drag-and-drop action.
const file = imageInput.files[0];
const error = validateLocalImageFile(file);
if (error) throw new Error(error);

const controller = new AbortController();
const result = await runLocalTool('image-resize', [file], {
  width: 1600, ratio: '16:9', fit: 'contain', background: '#101312'
}, controller.signal);

const url = URL.createObjectURL(result.blob);
preview.src = url;
download.href = url;
download.download = result.filename;
// Keep this URL until the preview is replaced or removed, then release it.
// URL.revokeObjectURL(url);
```

Inputs are local `File` objects only: PNG, JPEG and WebP, checked by signature before decoding; URLs, SVG and other formats are rejected. Limits: 20 MiB per file and per exported PNG, 4096 pixels a side, and 16 million pixels across retained images and output canvases. Image Grid takes up to eight files within that budget; the other processors take one. The engine releases its own bitmaps, canvases and object URLs on success, failure and cancellation. You own and must revoke any URL you create from the returned Blob.

| Operation | Settings |
| --- | --- |
| `image-filter` | `preset`: original, noir, warm, cool or punchy; `intensity`: 0–100; `colorEngine`: pixel or css; `seed`: 0–4294967295 for grain ([pixel color grade](#pixel-color-grade)); `film`: none, golden, teal-amber or matte; `lut`: `.cube` text ([LUTs and film looks](#luts-and-film-looks)) |
| `image-resize` | `width`, `height`: positive integers up to 4096; `ratio`: original, 1:1, 16:9, 9:16 or 4:5; `fit`: cover or contain; `crop`: smart or center; `background`: hex color |
| `image-grid` | `columns`: 1–4; `gap`: 0–80 pixels; `crop`: smart or center; `background`: hex color |
| `type-overlay` | `title`: 1–300 characters; `fontSize`: 12–240; `color`: hex color; `position`: top, center or bottom; `ink`: readable, image or exact ([readable titles](#readable-titles-and-image-palettes)) |

For a fixed resize ratio, width determines height when supplied; supplying only height determines width. With the original ratio, one supplied side preserves the source proportions, while both create that exact canvas. Cover fits use [focus-aware cropping](#focus-aware-cropping) unless `crop` is `center`.

### Composition workspaces

```js
import { CANVAS_LAB_AGENTS, runCanvasLab } from './src/canvas-lab.mjs';

const controller = new AbortController();
const output = await runCanvasLab(CANVAS_LAB_AGENTS['poster-lab'], [], {
  title: 'EXPLORE\nSOMETHING NEW', color: '#c6f87d', ratio: '4:5', treatment: 'editorial'
}, controller.signal);
```

`mockup` creates a phone, desktop or gallery frame from one image. `bento` fits up to eight images into an asymmetric layout. `blend` and `transition` need exactly two images and use `mix: 0–100`; `transition` draws a real [still transition](#still-transitions) at that time. `palette` pulls one image's [color palette](#color-palettes) (`count`, `sort`), `glitch` draws a [seeded glitch](#seeded-glitch) (`amount`, `effect`, `seed`) and `print` a [print look](#print-looks) (`look`, `scale`, `amount`, `seed`, ink `color`, riso `inks`). `poster` and `letter` accept one optional background image and a plain-text title of 1–180 characters, set in [balanced lines](#balanced-titles) with [readable ink](#readable-titles-and-image-palettes) unless `ink: 'exact'`. Ratios are 1:1, 4:5, 16:9 and 9:16; output is 1200 pixels wide. Inputs share the checks and 16-million-pixel budget above, and pending work can be cancelled. Crops are [focus-aware](#focus-aware-cropping); pass `crop: 'center'` for a centred fit. These tools export PNGs, not video or model-generated artwork.

### Focus-aware cropping

A centred crop often cuts off an off-centre subject. Each image is analysed once from a thumbnail of at most 96 pixels, about a millisecond of work, combining two signals:

- **Detail**: Sobel gradient magnitude of luminance.
- **Distinctiveness**: OKLab distance from the image's mean color, after the frequency-tuned salient-region method of Achanta et al., 2009.

The crop moves toward the window that holds the most interest near its centre, with a small centre prior to break ties. There is no model, network, face recognition or skin-tone heuristic. Flat images, matching aspect ratios and canvases that cannot be read keep the centred crop.

The same engine is available on its own for your own layouts:

```js
import { analyzeImageFocus, focusCoverRect } from './src/smart-crop.mjs';

const bitmap = await createImageBitmap(file);
const focus = analyzeImageFocus(bitmap, bitmap.width, bitmap.height); // null keeps a centred crop
const area = focusCoverRect(bitmap.width, bitmap.height, 1080, 1350, focus);
context.drawImage(bitmap, area.x, area.y, area.width, area.height, 0, 0, 1080, 1350);
```

`computeFocusMap(rgba, width, height)` and `findFocusCrop(map, width, height, aspect)` expose the pure steps, which also run in Node. Package consumers import `@optimai/creative-agents/smart-crop`.

### Vertical reframe

`@optimai/creative-agents/reframe` turns a landscape clip into a 9:16, 4:5 or 1:1 one that follows the subject. It plans once on small thumbnails (ten frames a second at 96 pixels wide is plenty), then draws every full frame with one `drawImage`.

```js
import { planReframe, reframeOutputSize, reframeWindowAt, drawReframedFrame } from '@optimai/creative-agents/reframe';

// frames: [{ time, data, width, height }], RGBA thumbnails read from the video at 10 fps
const plan = planReframe(frames, { aspect: '9:16', sourceWidth: video.videoWidth, sourceHeight: video.videoHeight });
const size = reframeOutputSize(video.videoWidth, video.videoHeight, '9:16'); // { width: 608, height: 1080 } for 1080p
canvas.width = size.width; canvas.height = size.height;
drawReframedFrame(canvas.getContext('2d'), video, reframeWindowAt(plan, video.currentTime));
```

Each frame names a target on the axis the crop can slide along. An explicit `subject: { x, y }` wins, then the area-weighted centre of `faces` (boxes as fractions, from any detector you already run), then the [focus-aware crop](#focus-aware-cropping) of its pixels or `focus` map. Frames that say nothing hold the last target, and a shot that opens blank starts on its first subject.

The crop holds still while the target stays inside a dead zone around its centre (`deadZone`, 0.1 of the crop), follows through a One-Euro filter when it leaves (`minCutoff` 0.6 Hz, `beta` 12, see [landmark smoothing](#landmark-smoothing)), and never moves faster than `maxSpeed` (1.5 crop widths a second).

Hard cuts are found by comparing neighbouring thumbnails ([`compareOutputs`](./host-integration.md#compare-two-results-with-a-beforeafter-slider)): a cut needs at least `cutChange` (0.25) of the pixels changed, structure below `cutSimilarity` (0.5), and that structure at least `cutContrast` (0.3) below the median of the two pairs either side, so a fast pan or drone shot is not a cut. Mark a frame `cut: true` or `cut: false` to override. At a cut the crop jumps to the new shot's subject, and `reframeWindowAt` never slides across it. `mode: 'hold'` keeps one crop per shot at the shot's median subject, for talking heads.

The plan is frozen: `windows` (one `{ time, x, y, width, height, target, cut, shot }` per sample, fractions of the source), `cuts`, `shots`, `axis` (`x` for a wide source, `y` for a tall one, `null` when the aspects match) and `moving` (the share of steps in which the crop moved). `reframeOutputSize` gives even export sizes for video encoders, never upscaled, with the long side capped at `maxSide` (1920). Plans are limited to 18,000 samples (30 minutes at 10 fps).

In a browser, `planVideoReframe(video, { aspect, mode, signal, onProgress })` does the sampling for you: it seeks a loaded `<video>` five times a second (at most 600 samples, so longer clips are sampled less often; clips up to five minutes), reads a 96-pixel thumbnail at each and plans with the video's real size. `reframeRecipeSettings(values)` maps the Vertical Reframe template's `aspect` and `framing` ("follow the subject" or "hold the centre") to plan options.

```js
import { planVideoReframe, drawReframeComparison, reframeWindowAt, createReframeRenderer, prepareReframeExport, reframeOutputSize } from '@optimai/creative-agents/reframe';
import { decodeMediaAudio, exportCanvasVideo } from '@optimai/creative-agents/video-export';

const plan = await planVideoReframe(video, { aspect: '9:16', mode: 'follow', signal });
// Preview: the source with the crop outlined and the outside dimmed, the vertical result beside it.
drawReframeComparison(preview.getContext('2d'), video, reframeWindowAt(plan, video.currentTime));
// Export: the source sound comes along only where this browser's export path can carry it.
const size = reframeOutputSize(video.videoWidth, video.videoHeight, '9:16');
const out = Object.assign(document.createElement('canvas'), size);
const ready = await prepareReframeExport({ ...size, fps: 30, audio: await decodeMediaAudio(file), mediabunny });
const renderer = createReframeRenderer({ plan, video, context: out.getContext('2d'), fps: 30, live: ready.live });
try { await exportCanvasVideo({ probe: ready.probe, mediabunny, canvas: out, frames: Math.round(video.duration * 30), fps: 30, audio: ready.audio, render: renderer.render, signal }); }
finally { renderer.close(); }
// ready.note says, in plain words, whether the original sound came along.
```

Frame-by-frame encoders (WebCodecs) seek to the middle of every frame, so the export is exact but slower than real time. The real-time recorder fallback (`live`) plays the video muted from the start and draws whatever frame is showing. `decodeMediaAudio` returns `null` for a clip with no sound the browser can decode, and `seekMedia` waits for a real `seeked` event.

### Perfect loop

`@optimai/creative-agents/loop` finds the stretch of a clip that repeats without a visible jump. `findLoop(frames, { minSeconds, maxSeconds })` scores every in/out pair on tiny luma thumbnails for the *seam* (SSIM-lite between the frame playback would show next and the loop's first frame) and *motion continuity* (the same score for the neighbours on both sides). Among near-equal pairs the shortest wins, so a periodic clip gives its true period. A seam below `cleanSeam` (0.9) gets a crossfade of 0.15–0.6 s, never more than a third of the loop; `crossfade: 'always' | 'never'` forces it.

```js
import { planVideoLoop, loopFrameAt, renderLoopFrame, drawLoopTimeline, createLoopRenderer, describeLoop } from '@optimai/creative-agents/loop';
import { exportCanvasVideo, probeVideoExport } from '@optimai/creative-agents/video-export';

const loop = await planVideoLoop(video, { minSeconds: 2, maxSeconds: 6, signal }); // 10 thumbnails a second, 48 px
describeLoop(loop); // "A 3.2 s loop from 1.4 s to 4.6 s: the seam matches 97%, so it repeats with a clean cut."
const at = loopFrameAt(loop, seconds);          // { a, b, mix, toSeam }: source times for any output time
renderLoopFrame(ctx, { a: video, b: partner, mix: at.mix }); // partner: a second element showing at.b
drawLoopTimeline(ctx, loop, { y: 690, height: 12, time: seconds, sourceDuration: video.duration });
const renderer = createLoopRenderer({ loop, video, context: out.getContext('2d'), fps: 30, repeats: 1 });
await exportCanvasVideo({ probe: await probeVideoExport({ ...size, fps: 30, audio: false, mediabunny }), mediabunny, canvas: out, frames: renderer.frames, fps: 30, render: renderer.render, signal });
```

With a crossfade of `c` seconds the loop plays from `start + c` to `end` and blends its last `c` seconds into `start … start + c`, so it lasts `period − c`. WebCodecs exports are frame-exact; the real-time recorder paces by the wall clock, so a slow seek can stretch a frame. A `finish` keeps the loop closed: its grain and dots hold still, so before encoding the seam changes no more than any other frame. A print look also needs a high `bitrate` (about 0.8 bits a pixel), or the encoder softens the grain through the loop and it snaps back at the seam. Loops are silent by design. `loopRecipeSettings(values)` maps the Perfect Loop template's `length` (short 0.8–3 s, medium 2–6 s, long 4–10 s) and `seam` choices. Limits: 900 samples and clips up to 60 seconds.

### Pixel color grade

Image Finish grades every pixel itself in OKLab, so a finish looks the same in every browser, and the same image, preset, intensity and seed always give identical bytes. Exposure is applied in linear light and the rest of the look in OKLab:

| Setting | Range (identity) | What it does |
| --- | --- | --- |
| `exposure` | −2 to 2 stops (0) | Scales linear light. |
| `contrast` | −1 to 1 (0) | An S-curve on lightness through black, white and mid grey, so mid grey stays put. |
| `fade` | 0 to 0.3 (0) | Lifts the blacks. |
| `saturation` | 0 to 2 (1) | Scales chroma; 0 is monochrome. |
| `vibrance` | −1 to 1 (0) | Boosts muted colors more than vivid ones. |
| `temperature`, `tint` | −1 to 1 (0) | Shift along OKLab b (blue ↔ yellow) and a (green ↔ magenta), weighted by lightness so blacks stay neutral. |
| `shadowHue`/`shadowTint`, `highlightHue`/`highlightTint` | 0–360°, 0 to 0.1 (0) | Split toning: one hue pushed into the shadows, another into the highlights. |
| `grain` | 0 to 1 (0) | Seeded luminance grain, strongest in the midtones, keyed on pixel coordinates. |

The five presets (`original`, `noir`, `warm`, `cool`, `punchy`) combine these settings; `intensity` scales each from its identity, so 0 is the untouched image. Large images are graded in cancellable bands. `output.colorEngine` reports `pixel`. `colorEngine: 'css'` gives the older filter look; it is also the fallback when a context cannot read its own pixels.

The engine is a public module that runs on any RGBA buffer in Node and the browser:

```js
import { GRADE_PRESETS, gradeColor, gradePixels, resolveGrade } from '@optimai/creative-agents/color-grade';

const pixels = ctx.getImageData(0, 0, width, height);
gradePixels(pixels.data, width, height, resolveGrade('warm', 0.6));                  // in place
gradePixels(pixels.data, width, height, resolveGrade({ fade: 0.08, grain: 0.3, shadowHue: 200, shadowTint: 0.03 }), { seed: 42 });
ctx.putImageData(pixels, 0, 0);
const swatch = gradeColor('#d8b48c', 'cool');                                         // preset chips and previews
```

`gradePixels(rgba, width, height, grade, { seed, rows })` grades in place and keeps alpha; `rows: [start, end)` grades one band with the same result as a single pass. `resolveGrade(presetOrSettings, amount)` validates and freezes a grade.

### LUTs and film looks

After the grade, Image Finish can apply a 3D lookup table: an original film look (`film`: `golden`, `teal-amber` or `matte`) or a creator's own `.cube` text (`lut`, which wins over `film`). `intensity` scales the LUT with the grade, and `output.lut` names what was applied. A look needs the pixel engine: with `colorEngine: 'css'`, or a context that cannot read its pixels, the run fails with a clear message. Both settings are engine-only, not recipe fields.

| Film | Character |
| --- | --- |
| `golden` | Warm highlights, slightly green-cool shadows, a gentle black lift and soft whites. |
| `teal-amber` | Teal-blue shadows and amber skin tones with stronger contrast. |
| `matte` | Lifted blacks, softened whites and muted color. |

The parser is strict and bounded: 3D tables only, `LUT_3D_SIZE` 2–65 before the table, optional `TITLE`, `DOMAIN_MIN`/`DOMAIN_MAX` (or `LUT_3D_INPUT_RANGE`) and `#` comments, exactly size³ rows of three numbers, and at most 16 MiB. 1D tables, unknown keywords, duplicates and stray rows are refused with the line number. Tables are indexed on encoded sRGB, red fastest, as grading tools export them; inputs outside the domain clamp to its edge.

```js
import { applyLut, createLut, filmLut, formatCubeLut, lutColor, parseCubeLut } from '@optimai/creative-agents/lut';

const lut = parseCubeLut(await file.text());                                          // throws with the line it refused
applyLut(pixels.data, width, height, lut, { amount: 0.8 });                           // trilinear, in place, alpha kept
const chip = lutColor('#c08060', filmLut('teal-amber'));                              // swatches for a film row
const cube = formatCubeLut(createLut(([r, g, b]) => [b, g, r], { size: 17, title: 'Swap' })); // bake and export your own
```

`applyLut(rgba, width, height, lut, { amount, rows })` gives identical bytes whole or band by band, and an identity table is lossless. `FILM_LOOKS` holds each film as a few numbers (gains, saturation, split tone, contrast, black and white points); `filmLut(name)` bakes it once into a shared 33³ table.

### Grade and LUT on the graphics card

`@optimai/creative-agents/gpu-pixels` runs the same grade and LUT as one WebGPU compute pass with the same arguments. Where WebGPU is missing, refused or lost, it runs the CPU functions instead and says so.

```js
import { createGpuPixelProcessor } from '@optimai/creative-agents/gpu-pixels';
import { filmLut } from '@optimai/creative-agents/lut';

const pixels = await createGpuPixelProcessor();             // navigator.gpu, or pass { device } to share one
await pixels.run(image.data, width, height, { grade: 'cool', seed: 2, lut: filmLut('teal-amber'), amount: 0.8 });
pixels.backend;                                              // 'webgpu', or 'cpu' with pixels.reason saying why
await pixels.gradePixels(image.data, width, height, 'noir'); // the CPU signatures, as promises
await pixels.applyLut(image.data, width, height, lut, { amount: 0.5, rows: [0, 200] });
pixels.destroy();
```

`run` grades, then applies the LUT. Pixels change in place, alpha is never touched, and runs are queued in call order. A WebGPU result matches the CPU within one level per channel; use the CPU functions when you need identical bytes on every device. A 12-megapixel grade plus LUT took about 35 ms in headless Chrome on an Apple GPU, against about 1.5 s on the CPU. Bad arguments reject the promise with the CPU's messages. A pass the GPU refuses is redone on the CPU from the untouched pixels; `fallback: false` gives you the error instead.

`runLocalTool('image-filter', files, values, signal, { pixels })` hands Image Finish's grade and LUT to such a processor in one call, and reports `output.pixelBackend`.

### Print looks on the graphics card

The same processor runs Print Shop's looks: `print(rgba, width, height, options)` is `printPixels` in place, with the same settings and the same checks.

```js
const pixels = await createGpuPixelProcessor();
await pixels.print(frame.data, width, height, { look: 'riso duotone', inks: 'orange + teal', seed: 9 });
pixels.printBackend({ look: 'error diffusion' });           // 'cpu': Floyd–Steinberg is serial and stays on the CPU
await runCanvasLab('print', files, values, { signal, pixels }); // Print Shop on the GPU; output.pixelBackend says where
```

**Bayer and blue noise match the CPU byte for byte, and so does riso for real ink pairs**; two riso inks that are almost the same colour can flip a rare cell, and halftone stays within one level. A 12-megapixel print took 30–50 ms per look in headless Chrome on an Apple GPU, against 0.6–1 s on the CPU. Floyd–Steinberg carries its error from cell to cell, so `print()` runs it on the CPU. A failed pass is redone on the CPU too, unless `fallback` is `false`. `planPrintGrain`, `printToneLevels` and `printDarkTable` from `print` are the steps both paths share.

### Camera and video frames on the graphics card

`frame(source, options)` sends one camera or video frame through the grade, then the LUT, then a print look, and draws it onto a canvas. On WebGPU, the frame goes from the source to the card to the canvas without being read back.

```js
const pixels = await createGpuPixelProcessor();
const loop = async () => {
  const shown = await pixels.frame(video, { target: canvas, grade: 'warm', lut: filmLut('matte'), print: { look: 'riso', scale: 2 } });
  shown.backend;                                             // 'webgpu', or 'cpu' after a fallback
  video.requestVideoFrameCallback(loop);
};
video.requestVideoFrameCallback(loop);
await pixels.frame(videoFrame, { target: canvas, width: 640, height: 360, grade: 'noir' }); // a WebCodecs VideoFrame, scaled
const { pixels: rgba } = await pixels.frame(bitmap, { print: 'halftone' });                 // no target: the RGBA comes back
```

- **Sources.** A `VideoFrame` or a `<video>` is imported with `importExternalTexture`, so it is not copied. A canvas, `OffscreenCanvas`, `ImageBitmap` or image is copied on the card with `copyExternalImageToTexture`.
- **Size.** `width` and `height` set the output size and default to the source's size. Scaling takes the nearest pixel. Each side can be up to 8192 pixels, and the frame up to 16 million.
- **Drawing.** The first frame gives `target` a WebGPU context (premultiplied alpha, the browser's preferred format). The canvas then shows the card's bytes exactly, and `toDataURL`, `toBlob`, `drawImage` and `captureStream` read the frame as drawn. A canvas that already has a 2D context keeps it and gets the frame through a read-back.
- **Read-backs.** A print reads back only its 1 KB histogram. Floyd–Steinberg reads the whole frame back for the CPU, and the frame then goes up again to be drawn. A `VideoFrame` is held until the card has used it, so you can `close()` it as soon as the promise resolves.
- **Matching the CPU.** Results match `run` and `print`, within one level. At 1280×720, a frame took about 1 ms for grade and LUT and 2–4 ms for riso or halftone in headless Chrome on an Apple GPU, against 45–115 ms on the CPU.
- **CPU fallback.** Without WebGPU, `frame` draws the source into the canvas's 2D context and runs the CPU functions. If the graphics card fails after a canvas already has a WebGPU context, that canvas cannot switch to 2D. `frame` then rejects with `code: 'canvas-taken'`: pass a new canvas, and later frames run on the CPU.

### Readable titles and image palettes

Poster Lab, Letter Pose and Title Frame sample the composition behind the title block, find its dominant colors, and check the ink against every color that covers at least 5% of that area. `ink` chooses what happens:

| `ink` | Behaviour |
| --- | --- |
| `readable` (default) | Keep `color` when it reaches 3:1 WCAG contrast (AA for large text) over each of those colors. Otherwise move only its OKLCH lightness, by the smallest step that passes. When that would take a big move, keep the color and draw the lightest scrim that passes behind the title; see [calm title placement](#calm-title-placement). `scrim: 'off'` always moves the lightness. |
| `image` | Start from the photo's accent (its most vivid color that is also present), then apply the same check. Falls back to `color`. |
| `exact` | Draw `color` unchanged, as before. |

`output.ink` reports the ink actually drawn, so a host can say so. Title Frame also draws its outline on the far side of the background. Environments that cannot read canvas pixels draw `color` unchanged.

The color engine is a public module that runs in Node and the browser:

```js
import { analyzeImageColors, mixColors, pickAccentColor, pickLegibleColor } from '@optimai/creative-agents/color';

const palette = analyzeImageColors(bitmap, bitmap.width, bitmap.height); // [{ color, weight, oklch }], or null
const accent = pickAccentColor(palette ?? []);                           // '#2452c4', or null for a neutral image
const behind = analyzeImageColors(canvas, canvas.width, canvas.height, { region: { x: 96, y: 1100, width: 1008, height: 260 } });
const { color, contrast, passes } = pickLegibleColor(behind, { prefer: [accent, '#c6f87d'], minContrast: 4.5 });
const hover = mixColors(color, '#ffffff', 0.2);                          // mixed in OKLab
```

| Export | What it does |
| --- | --- |
| `toOklab`, `toOklch`, `fromOklab`, `fromOklch` | Conversions after [Björn Ottosson's OKLab](https://bottosson.github.io/posts/oklab/). Out-of-gamut colors keep lightness and hue and lose chroma. |
| `parseHexColor`, `formatHexColor` | `#rgb`/`#rrggbb` ↔ `[r, g, b]`. Every function takes either form and returns `#rrggbb`. |
| `mixColors(a, b, amount)` | Perceptual mix in OKLab: black and white mix to a true mid-grey, red and blue stay colorful. |
| `contrastRatio`, `relativeLuminance` | WCAG 2.x, shared with [tier-0 verification](#tier-0-verification). Use these for conformance. |
| `lightnessContrast(text, background)` | A polarity-aware OKLab lightness difference on an Lc-like −100…100 scale, positive for dark text on a light background. It is a simple ranking aid, not APCA. |
| `pickLegibleColor(backgrounds, { prefer, minContrast })` | Tries each preferred color in order, keeps it or moves its lightness the least distance that passes over every background. With no passing option (black *and* white behind the text) it returns the strongest candidate, often a mid-tone, with `passes: false`: add a scrim. |
| `dominantColors(rgba, width, height, { count })` | Weighted k-means in OKLab over a 15-bit histogram with deterministic seeding, so the same pixels always give the same palette. Alpha weights each pixel. At most 262,144 pixels and 12 colors. |
| `pickAccentColor(palette)` | The swatch with the highest chroma × √weight, or null below `minChroma`. |
| `analyzeImageColors(source, width, height, { region, count })` | Palette of an image, video frame or canvas (or a region of it) from a 64-pixel thumbnail; null when pixels cannot be read. |

### Colour-vision check

About 1 in 12 men and 1 in 200 women see colors differently, most often red against green. `color-vision` shows what a picture looks like then, and finds what stops working. It runs in Node and the browser:

```js
import { checkInkVision, checkPaletteDistinct, colorVisionFilter, describeColorVision, simulateColorVision } from '@optimai/creative-agents/color-vision';

const view = simulateColorVision(imageData.data, { type: 'deutan' });              // new RGBA bytes; `out` writes in place
const check = checkPaletteDistinct(['#d62728', '#2ca02c', '#1f2433']);
check.collisions[0];                                                               // { type: 'deutan', a: 0, b: 1, colors, distance, normal }
describeColorVision(check);                                                        // "#d62728 and #2ca02c look alike with red-green color blindness. …"
matrix.setAttribute('values', colorVisionFilter('tritan'));                        // a live view: SVG <feColorMatrix>, no pixel reads
```

`type` is `protan` or `deutan` (red-green; deutan is the more common) or `tritan` (blue-yellow), and `severity` runs from 0 to 1 (the default). The matrices are the published ones of [Machado, Oliveira and Fernandes (2009)](https://www.inf.ufrgs.br/~oliveira/pubs_files/CVD_Simulation/CVD_Simulation.html), applied in linear RGB; keep an SVG filter on `linearRGB`. It is an approximation for design checks, not a diagnosis.

- `checkPaletteDistinct(colors, { types, severity, minDistance })` lists pairs closer than `minDistance` (OKLab, default 0.05) under a type although they are further apart with full colour vision. Pairs that are close for everyone go in `alike`. Palette Pull returns it as `output.paletteVision`.
- `checkInkVision(ink, surfaces, { minContrast, hueDistance })` lists the types under which a title that reads stops reading: it falls clearly below 3:1 (under 2.5:1), and hue no longer sets it apart. Deep red on black is one case. Poster Lab and Letter Pose return it as `output.inkVision` where pixels can be read. It never changes the ink.

### Balanced titles

Poster Lab, Letter Pose and Title Frame use the fewest lines a title needs at the largest size that fits, with the words spread as evenly as possible. Hard line breaks are kept. A title shrinks before any word is split or, in Poster Lab and Letter Pose, any line is dropped. Tracking tightens from +0.01em at 16px to −0.02em at 128px and leading from 1.25 to 1.08. `output.lines` reports the lines as drawn.

The typesetter is a public module that works with any measure function, in Node or the browser:

```js
import { breakLines, canvasMeasure, fitTitle, opticalSize } from '@optimai/creative-agents/typeset';

const measure = canvasMeasure(context, size => `800 ${size}px Inter, system-ui`);
const title = fitTitle('Make something remarkable for the people you love', { measure, width: 900, height: 500, maxSize: 160, maxLines: 4 });
context.font = `800 ${title.fontSize}px Inter, system-ui`;
context.letterSpacing = `${title.tracking}px`;
title.lines.forEach((line, index) => context.fillText(line, 60, 80 + index * title.lineHeight));
```

`breakLines(text, { measure, width, fontSize, wrap, tracking })` breaks at one size. `wrap` is `balance` (default: the fewest lines, as even as possible), `pretty` (even lines and a free last line, but never a lone short word) or `greedy` (first fit). `fitTitle` searches sizes from `maxSize` down to `minSize` and reports `fits: false` when nothing fits and `split: true` when a word had to be broken. `opticalSize(fontSize)` returns the tracking (em) and leading it uses; pass `tracking` or `leading` to override them.

### Calm title placement

Poster Lab and Letter Pose use `position: 'auto'` by default: the title goes to the calmest part of the composed image instead of over the subject. The block is scored at a grid of spots on the smart-crop focus map, with a gentle cost for leaving the layout's usual spot (bottom for Poster Lab, centre for Letter Pose). It moves only when the new spot is clearly calmer, by a quarter of the image's average interest. Left-aligned compositions can also move sideways, and the Poster Lab shade follows the title. A blank artboard, an unreadable image and the fixed `top`, `center` and `bottom` positions never search.

Title Frame keeps its `position` field (`bottom` by default) and also accepts `position: 'auto'`.

A scrim is drawn only when the ink still fails 3:1 contrast and a small lightness move would not fix it: a soft rounded panel, black behind light ink and white behind dark, at the lowest opacity (15–60%) that passes. If that falls short, the ink also moves. `output.placement` (`{ position, x, y, width, height, moved }`) and `output.scrim` (`{ color, opacity }` or null) report what was drawn; `scrim: 'off'` and `ink: 'exact'` turn this off.

The placement steps are a public module that runs in Node and the browser:

```js
import { analyzeImageFocus } from '@optimai/creative-agents/smart-crop';
import { chooseTitleInk, placeTextBlock } from '@optimai/creative-agents/text-placement';

const focus = analyzeImageFocus(canvas, canvas.width, canvas.height);
const place = placeTextBlock(focus, { canvas, block: { width: title.width, height: title.height }, bounds: { x: 60, y: 120, width: 960, height: 1200 }, home: { x: 0, y: 1 } });
const { ink, scrim } = chooseTitleInk(backgroundsUnder(place), { prefer: ['#ffffff'], minContrast: 3 });
```

`placeTextBlock` also takes `homeBias` (default 0.25, in units of average interest), `minGain` (default 0.25), `columns`, `rows` (at most 33 each) and `breathing` (pixels, default 4% of the shorter side), and returns `interest` and `homeInterest` so you can explain a move. `regionInterest(focus, rect, canvas)` scores any rectangle, and `fitScrim(backgrounds, ink, { minContrast, minOpacity, maxOpacity, color })` returns the lightest scrim on its own, with the backgrounds as seen through it.

### Safe zones

Social apps draw buttons and captions over a post. `safe-zone` holds three presets: `vertical` (a video feed with a caption band and side buttons), `story` and `square` (a feed whose grid crops to the middle). They are cautious approximations, not any platform's specification, and app layouts change, so check a real upload.

```js
import { describeSafeZone, safeZoneOverlays, safeZoneRect } from '@optimai/creative-agents/safe-zone';

const frame = { width: 1200, height: 1500 };
safeZoneRect('vertical', frame);       // the clear part, as fractions of the picture
safeZoneOverlays('vertical', frame);   // [{ id: 'rail', label: 'side buttons', x, y, width, height }, …]
describeSafeZone('vertical', [{ x: .1, y: .75, width: .6, height: .1 }], { frame });
```

A picture of another shape is letterboxed on a vertical screen, or cropped to the middle in a square feed, before it is measured. Poster Lab, Letter Pose and Title Frame accept the engine-only setting `safeZone` (`none` by default, or a preset) and fit the title inside the clear part at every `position`. To keep a title off your own logo, pass `placeTextBlock` up to 16 `avoid` rectangles in canvas pixels: the block takes the nearest clear spot, or the calmest one with `auto`, and reports `clear`.

### Still transitions

Transition Lab draws one frame of a move between two shots at `mix` (0–100, the time through the move) and a strip of the whole move. `transition` is `wipe` (a feathered edge travelling in `direction`: `right`, `left`, `down` or `up`), `radial` (an iris from the centre), `luma` (the brightest parts of the first shot give way first), `push` (both shots slide together in `direction`) or `dissolve`. Recipe aliases: *match cut* draws `radial`, *camera move* `push`, *light wipe* `wipe` and *morph* `luma`. `pace` sets the feathered edge (`quick` 4%, `gentle` 15%, `slow cinematic` 35% of the move) and time is eased in and out. Frame 0 is exactly the first shot and frame 100 exactly the second.

`frames` (default 5; 0, or 2–12) sets the strip: one PNG of evenly spaced frames, each at most 320 pixels wide. The result adds `output.transition` (`{ style, direction, pace, progress }`, with `requested` when a canvas that cannot read its pixels fell back to a dissolve) and `output.strip` (`{ blob, width, height, frames }`, each frame's time in percent, or null). For a video of the whole move, `createTransitionClip` draws each frame for [video export](./host-integration.md#export-video-with-webcodecs-or-the-recorder).

The compositor is a public module that works on any RGBA buffers in Node and the browser:

```js
import { composeTransition, resolveTransition, transitionProgress, transitionTimes } from '@optimai/creative-agents/transition';

const plan = resolveTransition({ style: 'wipe', direction: 'left', pace: 'gentle' });
const frame = composeTransition(first.data, second.data, width, height, transitionProgress(0.4, plan.ease), plan);
const times = transitionTimes(8);                                                    // 0, 1/7 … 1 for a contact sheet
```

`resolveTransition` also takes `ease` (`linear`, `in-out` or `out`), `softness` (0 for a hard edge, up to 1) and `center` (`[x, y]` fractions, to open an iris on a subject). Every style but `push` can write into one of its inputs; the output is opaque.

### Seeded glitch

Glitch Cut draws a still-image glitch from a seed. `effect` is `blocks` (shifted row bands and shuffled blocks), `trails` (a wide RGB split smeared into colour trails) or `echoes` (faint offset copies and deeper scanlines). Recipe aliases: *block displacement* draws `blocks`, *colour trails* `trails` and *frame echoes* `echoes`. `amount` (0–100, default 35) scales every part, and 0 is the untouched image. The same image, effect, amount and `seed` (0–999999, default 1) give identical bytes on every engine. It is a still effect and never flashes.

The result adds `output.glitch` (`{ effect, seed, amount, engine }`). `engine` is `pixels` for the full glitch, or `bands` where a canvas cannot read its pixels: then only the seeded band shifts and a soft tint are drawn, still reproducible from the seed.

The glitch is a public module that works on any RGBA buffer in Node and the browser:

```js
import { glitchPixels, planGlitch, randomGlitchSeed } from '@optimai/creative-agents/glitch';

const seed = randomGlitchSeed();                                        // keep it to reproduce this look
const plan = planGlitch(width, height, { effect: 'trails', amount: 60, seed });
glitchPixels(image.data, width, height, plan, image.data);              // in place
```

`planGlitch` returns the layout (row `bands` with their `shift`, `blocks` with their move, the RGB `split`, `scanlines` and `echoes`) so a host can explain or animate it. `mulberry32(seed)` is the generator underneath, and `resolveGlitch` validates settings on their own.

### Print looks

Print Shop prints one still image on paper (`paper`, default a warm `#f4efe6`). `look` picks the process:

| `look` | Recipe name | What it draws |
| --- | --- | --- |
| `riso` | *riso duotone* | The image separated into two inks (`inks`: *pink + blue*, *orange + teal*, *yellow + purple* or *red + black*), each laid down as blue-noise grain and multiplied on the paper, with the first ink a few pixels off register (`register`) |
| `halftone` | *halftone dots* | Dots on a turned screen (`angle`, default 45°), sized by each cell's mean tone: `round` dots, past 50% round holes; `ellipse` dots that chain along the screen in the midtones; or `line`s that widen with the tone (`dot`) |
| `floyd-steinberg` | *error diffusion* | Floyd–Steinberg error diffusion, serpentine so the error never streaks one way |
| `bayer` | *ordered dither* | An 8 × 8 Bayer threshold: the crisp crosshatch of early screens |
| `blue-noise` | *blue-noise grain* | A 64 × 64 void-and-cluster threshold tile: even grain without a visible pattern |

The one-color looks print in `color` (default `#1f2433`). `scale` (1–12, default 3) is the dither cell in pixels; halftone cells are four times larger. `amount` (0–100, default 100) mixes the print over the original. `seed` (0–999999, default 1) moves the blue-noise tile and sets the riso misregistration: the same image and settings give identical bytes on every engine. Tones are stretched between their 0.5th and 99.5th percentiles, then lightened for dot gain (`dotGain`, 0–1, default 0.45: coverage becomes x·(1 − g) + x²·g). On a canvas that cannot read pixels, Print Shop fails with a clear message rather than exporting the unprinted image. The result adds `output.print` (`{ look, scale, amount, seed, inks | ink, paper }`, plus `angle` and `dot` for a halftone that is not round at 45°, and `misregister` for a riso with a chosen register).

Paper and screen are optional recipe settings, and a recipe without them prints exactly as before:

| Setting | Values | What it changes |
| --- | --- | --- |
| `paper` | a hex colour, default `#f4efe6` | The unprinted colour of every look; inks multiply over it in riso |
| `angle` | 0–90 degrees, default 45 | The halftone screen's turn: 0 and 90 give a square grid or vertical lines, 15 and 75 the angles printers give other inks |
| `dot` | *round*, *ellipse*, *line* | The halftone dot shape; every shape keeps the tone |
| `register` | *natural*, *exact*, *1 px* … *4 px* | Riso's first-ink offset: *natural* is the seeded 1–5 px that grows with the width, *exact* prints in register, and *1–4 px* moves each axis between half of that and all of it in the seeded direction (`misregister` 0–4 in `printPixels`) |

The looks are a public module that works on any RGBA buffer in Node and the browser:

```js
import { printPixels, separateDuotone, blueNoiseMatrix } from '@optimai/creative-agents/print';

printPixels(image.data, width, height, { look: 'riso', inks: 'orange + teal', seed: 7 }, image.data); // in place
printPixels(image.data, width, height, { look: 'halftone', scale: 4, ink: '#102030' }, image.data);
printPixels(image.data, width, height, { look: 'halftone', angle: 15, dot: 'line', paper: '#fff8e8' }, image.data);
printPixels(image.data, width, height, { look: 'riso', misregister: 0 }, image.data);               // in register
const [pink, blue] = separateDuotone([180, 90, 140], '#ff48b0', '#0078bf');                       // ink coverages, 0–1
```

`bayerMatrix(size)` and `blueNoiseMatrix(size)` return the threshold ranks for your own shaders, `printScreen(angle)` a turned screen's cosine and sine, and `resolvePrint` validates settings on their own. The graphics card (`gpu-pixels` `print()`) takes the same settings.

### Color palettes

Palette Pull reads the colors of one photo and draws a swatch card: the photo and one swatch per color, labelled with its name, hex, `oklch()` value and share of the image. `count` is 2–12 for the engine, 3–12 in recipes (default 6). `sort` is `weight` (*by presence*), `lightness` (*by lightness*, light to dark) or `hue` (*by hue*, neutrals last). Colors come from a thumbnail of the whole photo, not the crop the card shows, through the same deterministic k-means as `dominantColors`. On a canvas that cannot read pixels, it fails with a clear message rather than inventing colors. The result adds `output.palette` (`{ name, sort, colors: [{ name, hex, oklch, css, weight }], roles: { background, text, accent } }`), named after the selected file.

`roles.background` is the most present color, `roles.text` reads over it at 4.5:1 or better (a palette color when one does, otherwise one whose lightness was moved) and `roles.accent` is the most vivid color that is also present, or `null` for a grey palette. Names are plain English from OKLCH lightness, chroma and hue (`deep teal`, `light orange`, `warm white`); two colors that share a name become `dark blue` and `dark blue 2`.

The palette module turns any palette into files other tools open, in Node and the browser:

```js
import { paletteFiles, pullPalette, readAse, buildPalette } from '@optimai/creative-agents/palette';

const palette = output.palette ?? pullPalette(thumbnail.data, thumbnail.width, thumbnail.height, { count: 6, sort: 'hue' });
for (const file of paletteFiles(palette)) save(new Blob([file.data], { type: file.type }), file.filename);
// sunset.css  :root { --palette-1: #c0392b; … --palette-bg/-text/-accent } and the same in oklch() under @supports
// sunset.json { format: 'optimai.palette', version: 1, name, sort, colors, roles }
// sunset.ase  Adobe Swatch Exchange: one group of global RGB swatches
// sunset.gpl  GIMP palette, also read by Inkscape, Krita and Aseprite
const imported = buildPalette(readAse(bytes).colors.map(color => color.hex)); // RGB, gray, CMYK and Lab swatches
```

`paletteCss(palette, { prefix, selector })` names the variables and the rule they go in; `paletteJson`, `paletteAse` and `paletteGpl` write one format each. `readAse` reads `.ase` files up to 1 MB and 4,096 swatches and counts the swatches it cannot convert in `skipped`.

### One recipe, many pictures

`@optimai/creative-agents/batch` runs one recipe over a folder of pictures. It works with any canvas template made from one picture (Image Finish, Mockup Maker, Print Shop, Palette Pull, Poster Lab, Glitch Cut, Letter Pose); blends, transitions and multi-picture layouts are refused. One bad picture is reported in its own result and the batch carries on; only cancelling stops it.

```js
import { runRecipeBatch, createBatchZip } from '@optimai/creative-agents/batch';
import { saveBlob } from '@optimai/creative-agents/video-export';
import { describeProgress } from '@optimai/creative-agents/progress';

const controller = new AbortController();
const batch = await runRecipeBatch({ templateId: 'print-shop', values: { look: 'riso', seed: 7 } }, [...input.files], {
  concurrency: 2, signal: controller.signal,
  onProgress: event => (status.textContent = describeProgress(event)), // "Rendering · 3 of 12"
  onResult: result => result.ok || console.warn(result.file.name, result.error),
});
saveBlob(await createBatchZip(batch, { folder: 'print-shop' }), 'print-shop.zip');
```

The recipe is `{ templateId, values }` (portable values, checked like a saved recipe), `{ templateId, settings }` (engine settings exactly as a workspace holds them) or a v1 manifest. `concurrency` is 1–4 (default 2) and a batch holds at most 100 pictures. Results keep the order of the files, whatever order they finish in: `{ index, ok: true, output, record, filename }` or `{ index, ok: false, error, code }` with `code` `too-large`, `unreadable` or `failed`. Each `record` is the same run record a single run of that picture makes, so its hash matches the workspace's. `run` replaces the engine call for a host that already owns one; `pixels` passes a `gpu-pixels` processor through.

`createBatchZip` saves every made picture (`01-holiday.png`, `02-holiday.png`: numbered, so names never collide) plus a `manifest.json` with each file's run record and each failure's reason. Source file names stay out of the manifest unless `sourceNames: true`.

The ZIP writer is its own dependency-free subpath, `@optimai/creative-agents/zip`: `createStoreZip(entries)` returns a Blob and `storeZipBytes(entries)` a Uint8Array for servers and build scripts. Entries are stored, not compressed. Names are UTF-8 and must be relative paths without `..`, empty or duplicate parts; every entry carries one fixed time (1980-01-01 unless `date` is given), so the same entries give the same bytes. At most 10,000 entries and 2 GiB (no ZIP64). `crc32(bytes, previous)` is exported too.

### Tier-0 verification

Before paying a model to judge a draft, an agent can reject the obviously broken ones locally. `@optimai/creative-agents/verify` provides deterministic checks with no model, network or dependency. They run in Node and the browser in milliseconds:

| Check | Passes when |
| --- | --- |
| `checkTextContrast` | The 5th-percentile WCAG contrast of known-color text over the pixels behind it reaches `minRatio` (4.5 by default; 3 for large text). A low percentile, not the mean, so a busy background cannot hide. |
| `checkTextSize` | Rendered text is at least `minPx` tall. |
| `checkTextOverlap` | Text boxes cover at most `maxShare` of the image's visual interest, measured on the focus map above. |
| `checkSafeZone`, `checkAspect`, `checkDuration`, `checkCount` | Boxes stay inside the safe zone (a 5% inset, your `zone`, or a [preset](#safe-zones) with the picture's `frame`); the delivered size, duration and detector count are within bounds. |
| `checkPalette` | Enough opaque pixels are within `maxDeltaE` of a brand color in OKLab. |
| `checkCutAlignment` | Enough edit cuts land within `tolerance` seconds of a beat, from any beat tracker. |

```js
import { computeFocusMap } from './src/smart-crop.mjs';
import { checkTextContrast, checkTextOverlap, summarizeChecks } from './src/verify.mjs';

const { data } = context.getImageData(0, 0, 96, 120); // a thumbnail of the poster
const headline = { x: 0.08, y: 0.06, width: 0.84, height: 0.14 };
const summary = summarizeChecks([
  checkTextContrast(data, 96, 120, headline, [255, 255, 255]),
  checkTextOverlap({ map: computeFocusMap(data, 96, 120), width: 96, height: 120 }, [headline]),
]);
if (!summary.pass) console.log('Regenerate before judging:', summary.failed);
```

Every result is `{ check, pass, score, threshold, confidence, costMs }`. Scores are oriented so that higher is better and `pass` means `score >= threshold`, so a host can calibrate any score into a probability with one monotone fit. `confidence` is a margin from the threshold (0.5–1), not a probability. Pass thumbnails: pixel checks read at most 262,144 pixels.

To execute a saved composition recipe, normalize its fields before rendering:

```js
import { canvasLabRecipeSettings, runCanvasLab } from './src/canvas-lab.mjs';

const settings = canvasLabRecipeSettings('poster-lab', {
  title: 'A NEW PERSPECTIVE', format: 'wide banner', style: 'cinematic'
});
const output = await runCanvasLab(settings.operation, [], settings, controller.signal);
```

The normalizer merges source defaults and maps legacy names: poster `format` to `ratio`, letter `text` to `title`, `style` to `treatment`, glitch `intensity` to `amount`, glitch treatments to `effect`, print styles to `look` and palette orders to `sort`. Explicit canonical values win, so do not merge defaults into the values before calling it. `runCanvasLab` itself takes direct engine settings.

## Selected-agent model setup

`getModelSetupPolicy(model, environment)` is a pure public policy: it never fetches a model, starts a worker or asks for camera permission. A host applies it when the user opens a model-backed agent, then calls the reviewed download/load API in code. This keeps preparation convenient while making size, progress, cancellation and retry visible.

```js
import { getModelSetupPolicy } from './src/model-setup.mjs';
import { VISION_MODELS, loadVisionModelBuffer } from './src/vision-runtime.mjs';
import { describeProgress } from './src/progress.mjs';

const policy = getModelSetupPolicy(VISION_MODELS['face-reference'], {
  browser: true, webGPU: Boolean(navigator.gpu),
  saveData: navigator.connection?.saveData,
  effectiveType: navigator.connection?.effectiveType,
  deviceMemory: navigator.deviceMemory
});
// Always show policy.reason, model size, progress and a Stop control in the host.
if (policy.mode === 'automatic') {
  const bytes = await loadVisionModelBuffer('face-reference', {
    signal: controller.signal, onProgress: progress => showProgress(describeProgress(progress)) // "Downloading 1.2 MB of 3.8 MB · 32%"
  });
  // Pass these owned verified bytes to the reviewed local tracking worker.
}
// manual: display Download and let that click call the same preparation API.
// unsupported: keep basic filters, procedural demos, canvas tools or guided direction available.
```

Data Saver and 2G connections use manual setup, and so do large models on 3G or when reported device memory is below 4 GB. A required but unavailable WebGPU environment is unsupported. Automatic mode prepares only the selected reviewed model. Cancel preparation when a workspace closes, preserve its user's input and offer a deliberate retry; cancel is not permission to restart a download automatically.

### Setup controller and sizes

`createModelSetupController({ load, check, cancel, bytes, name, policy })` runs the visible setup flow so every host shows the same states: `idle → checking → downloading (loaded, total) → verifying → ready`, or `failed` / `unsupported`. It never fetches by itself. `load({ signal, onProgress })` is your reviewed call (`downloadVisionModel`, browser writer `load()`…), and the optional `check({ signal })` returns `{ ready, available, loading, cached, message }`.

```js
import { createModelSetupController, describeModelSetup, getModelSetupPolicy } from './src/model-setup.mjs';
import { BROWSER_AGENT_MODEL } from './src/browser-writing-runtime.mjs';

const size = describeModelSetup(BROWSER_AGENT_MODEL); // { download: '453 MB', memory: 'about 1.7 GB GPU memory', label }
const setup = createModelSetupController({
  name: 'writing AI', bytes: BROWSER_AGENT_MODEL.downloadBytes,
  policy: () => getModelSetupPolicy({ bytes: BROWSER_AGENT_MODEL.downloadBytes, requiresWebGPU: true }, readEnvironment()),
  check: async () => ({ ...await runtime.status(), cached: await isCached() }),
  load: ({ signal, onProgress }) => runtime.load({ signal, onProgress }),
  cancel: () => runtime.cancel(),
});
setup.subscribe(state => render(state.state, state.progress, state.progressLabel)); // "120 MB of 453 MB"
await setup.check({ autoStart: true }); // ready, unsupported, observes a load already running, or starts when cached/automatic
stopButton.onclick = () => setup.abort(); // back to idle; late progress from the stopped run is ignored
```

The state object is frozen and replaced on every change, so `subscribe`/`getState` work with React's `useSyncExternalStore`. Progress accepts `{ stage | phase, loaded, total, progress, message }`: a fraction is converted to bytes with the declared `bytes`, a reported `total` replaces it, and bytes never move backwards within a run. A second `start()` joins the running one, and a user's `start()` or `abort()` during `check()` wins over the late result. A check that finds a load already running polls it (`pollMs`, default 800); `abort()` then calls your `cancel`. `reset({ state, message })` resyncs after the model was released elsewhere. With a `check`, the controller starts in `checking`; pass `policy` as a function so browser hints are not read during server rendering. `dispose()` on unmount stops only this controller's own download and polling. `formatBytes` uses decimal units (`453 MB`, `1.7 GB`), and `describeModelProgress({ loaded, total })` gives `"120 MB of 453 MB"`.

`downloadVisionModel`, `loadVisionModelBuffer` and browser writer `load()` remain explicit function calls internally. Recipes contain neither download policy nor model/worker URLs. Inference stays separate from setup: preparing a model does not generate a new take, request a camera or trigger paid production.

## Browser writing

Install the reviewed optional dependency in your isolated browser host:

```sh
npm install --save-exact @mlc-ai/web-llm@0.2.85
```

Create a local worker entry that imports `WebWorkerMLCEngineHandler` from WebLLM and calls the kit's `attachBrowserWritingWorker(WebWorkerMLCEngineHandler)`, and bundle it locally; a recipe cannot supply its own worker URL. `load()` downloads only the configured public Qwen 3.5 0.8B model and its compiled WebGPU library, approximately **453.2 MB** the first time. HTTPS or localhost, Web Workers, WebGPU with `shader-f16` and approximately 1.63 GB of GPU memory are required. The context is 4096 tokens. Support checks are conservative and cannot guarantee successful allocation on every GPU.

```js
import { createBrowserAgentRuntime } from './src/browser-writing-runtime.mjs';

const controller = new AbortController();
const writer = createBrowserAgentRuntime({
  createWorker: () => new Worker(new URL('./writing-worker.mjs', import.meta.url), { type: 'module' }),
  loadEngine: () => import('@mlc-ai/web-llm')
});
const support = await writer.status(); // No engine or model download.
if (!support.available) throw new Error(support.message);
await writer.load({ signal: controller.signal }); // Host calls this after the setup policy permits preparation.
const draft = await writer.run({
  templateId: 'story-seed', brief: 'An explorer helps a lost cloud.',
  values: { form: 'manga', style: 'manga' }, signal: controller.signal
});
console.log(draft.sections); // Plain untrusted text; never raw HTML.
```

The host's `writing-worker.mjs` contains only the reviewed SDK wiring:

```js
import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';
import { attachBrowserWritingWorker } from './src/browser-writing-worker.mjs';
attachBrowserWritingWorker(WebWorkerMLCEngineHandler);
```

The five writing contracts are Cast Notes, Style Brief, Storyboard Builder, Prompt Branches and Story Seed. Briefs are limited to 2,000 characters in the browser, with a 2,048-token output budget. New storyboards start with three scenes; longer ones are written scene by scene with preceding actions as context and can take several minutes. A malformed or incomplete draft receives one bounded repair; failure is reported without substituting a canned document. `cancel()` terminates the active worker, and `unload()` releases the session. Prompts and generated text remain in the browser, with no server or Ollama fallback.

The model weights are pinned to Hugging Face commit `0ec138972555613c1d7812a821778ad0398c8790`; the compiled library is pinned to commit `025bcaf3780fa8254f5e5efd3bfea0a5397248f4`. Config, tokenizer files and compiled library use fixed integrity checks. WebLLM does not provide a per-shard integrity check for all weights, so the kit does not claim that guarantee. The WebLLM library and Qwen weights retain their upstream Apache-2.0 licenses; the kit's MIT license does not replace them.

## Built-in browser writing

Desktop Chrome and Edge ship a language model with the browser and expose it to pages as the Prompt API (`LanguageModel`). The `builtin-writing-runtime` subpath runs the same five writing contracts on it, with the same validator, one repair and `BrowserAgentError` codes as the WebLLM runtime. There is nothing to install or bundle and no worker: the browser owns, downloads, shares between sites and updates the model, so a creator whose browser already has it writes at once.

```js
import { createBuiltinAgentRuntime } from './src/builtin-writing-runtime.mjs';

const writer = createBuiltinAgentRuntime();
const status = await writer.status({ language: 'en' }); // Asks the browser only; never starts a download.
// status.state: 'available' (ready now), 'downloadable' or 'downloading' (call load), 'unavailable' (see status.reason)
if (!status.available) throw new Error(status.message);
downloadButton.onclick = () => writer.load({ onProgress: ({ progress }) => render(progress) }); // Only needed until status.ready.
const draft = await writer.run({
  templateId: 'style-brief', brief: 'A lighthouse keeper befriends a storm.', language: 'en', signal: controller.signal
});
console.log(draft.provider, draft.sections); // 'builtin'; plain untrusted text, never raw HTML.
```

`status()` reports `reason: 'api-unavailable'` (no built-in model in this browser, including every phone today), `'device-unsupported'` (the browser has the API but this machine cannot run the model) `'language-unsupported'`, or `'timeout'` when the browser does not answer within four seconds (seen in headless Chrome). Offer the WebLLM or Ollama backend in those cases; this runtime never falls back to a server. When the model still has to be downloaded, call `load()` from a click or key press: browsers refuse to start that download without a user gesture, and the runtime reports the refusal as `download-failed` with a message that says so. The download is several gigabytes, is handled by the browser and may continue after `cancel()`.

`language` is the language of the brief and the writing as a BCP 47 tag (default `en`); only its base is used, and the runtime asks the browser whether it is supported. Every draft runs in a fresh session with the writing schema as the Prompt API's `responseConstraint`, and the session is destroyed afterwards. Briefs are limited to 2,000 characters, and storyboards longer than three scenes are written scene by scene. `model` in the result is `browser-built-in`: the browser chooses the actual model and a host or recipe cannot. The SDK has not measured writing quality across browsers, so keep another backend available.

## Browser vision

Install the reviewed optional dependency in your isolated browser host:

```sh
npm install --save-exact @mediapipe/tasks-vision@1.1.0
```

Bundle a local worker that imports the MediaPipe namespace and calls `installVisionWorker(vision)` from `src/vision-processor.mjs`. Copy the official `vision_wasm_module_internal.js` and `.wasm` files into the host's static assets and pass their same-origin directory as `wasmBaseUrl`. No worker, executable URL or WASM path comes from a recipe; the host serves the reviewed assets and keeps their upstream dependency and model licenses.

```js
import { downloadVisionModel, runBrowserVision } from './src/vision-runtime.mjs';

const controller = new AbortController();
const file = imageInput.files[0]; // A local file selected by the user.
await downloadVisionModel('person-cutout', { signal: controller.signal }); // Host policy or manual Download action.
const result = await runBrowserVision('person-cutout', file, {
  background: 'transparent', threshold: .5, softness: .12, edge: 'refined'
}, {
  workerFactory: () => new Worker(new URL('./vision-worker.mjs', import.meta.url), { type: 'module' }),
  wasmBaseUrl: new URL('./vision-wasm/', location.href).href,
  signal: controller.signal
});
console.log(result.blob, result.analysis);
```

Person Cutout uses Selfie Segmenter (249,537 bytes) for people in portrait photos. Motion Pose uses Pose Landmarker Lite (5,777,746 bytes) for one person's 33 body landmarks. Face Performance uses Face Landmarker (3,758,596 bytes) for one visible face's 478 landmarks and raw blendshape coefficients. It does not identify people, infer personality or emotions, or swap faces. Models are fixed official Google storage version-1 files, checked by exact byte length and SHA-256. `getVisionModelStatus()` reads the local cache only and `runBrowserVision()` never downloads; `loadVisionModelBuffer()` returns owned verified bytes and prepares a missing model unless `downloadIfMissing: false`.

**Tap to select.** For a host's own picture editor, `openObjectSelect(image, { workerFactory, wasmBaseUrl })` opens one picture with MediaPipe's MagicTouch interactive segmenter (`object-select`, 6,227,884 bytes, Apache-2.0), pinned, verified and never downloaded implicitly, like the models above. `session.select({ x, y })` takes a 0–1 point and resolves a mask, never a cut-out, or rejects `no-subject`. One worker keeps both loaded until `session.dispose()`, so later taps only run the model. Small or far-away subjects are out of the model's scope, and it must never be used for surveillance or to recognise people.

Vision progress events use the shared [progress shape](./host-integration.md#show-staged-progress-with-one-event-shape): `stage` is download, verify, ready, prepare, warmup, analyze or render, downloads carry `loaded`/`total` bytes, and the older `phase` field is kept (`initialize` there is `warmup`).

Vision requires HTTPS or localhost, Web Crypto, Web Workers, ImageBitmap, OffscreenCanvas and WASM SIMD. It runs in a CPU worker and needs no WebGPU.

Selected PNG, JPEG and WebP images remain in the browser. Inputs are limited to 20 MiB, 4096 pixels per side and 16 million pixels; analysis and PNG output are scaled to at most 1600 pixels per side. The CPU WASM worker is stopped after 60 seconds or on cancellation. Results depend on subject visibility and the model's training scope: an undetected subject produces an error, never a fabricated result. Raw landmarks are in `result.analysis` for a reviewed JSON export.

### Matte refinement

Person Cutout's mask comes from a small model at low resolution, so on its own it smears hair and leaves a band of the old background around the person. With `edge: 'refined'` (the default; `'soft'` keeps the earlier upscaled mask) the worker snaps the mask to the photo's own edges and cleans the edge colours before it writes the PNG. `analysis.edge` and `analysis.refinement` (`method`, `radius`, `workSize`) say what ran.

The same step is a public module, `@optimai/creative-agents/matte`, for any coarse mask: a segmenter, a depth cut or a hand-painted one.

```js
import { applyMatte, createMatteRefiner } from '@optimai/creative-agents/matte';

const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
// mask: one value per pixel at any size; Float32Array as 0–1, byte arrays as 0–255.
const { coverage } = applyMatte(image, { data: maskValues, width: 256, height: 256 });
ctx.putImageData(image, 0, 0); // alpha written, edge colours cleaned

// Video: one refiner per stream keeps its scratch planes between frames.
const refiner = createMatteRefiner({ maxSide: 320 });
const { alpha } = refiner.refine(frame, mask); // full-size alpha, 0–255, image untouched
refiner.dispose();
```

How it works, in linear time for any window size:

1. **Colour guided filter** (He, Sun & Tang). On a working grid of at most `maxSide` (512) pixels, every window fits alpha as a linear function of the photo's RGB, so the edge moves to where the colour changes. The averaged coefficients are applied to the full-size photo.
2. **Edge band.** A smoothstep over `0.5 ± band` (0.3) makes the smeared ramp crisp again; `band: 0.5` keeps the filter's own ramp.
3. **Foreground colour** (`apply` only, blur-fusion after Forte & Pitié) removes the old background's tint from hair and edges. `foreground: false` writes alpha only.

| Option | Default | Range | Effect |
| --- | --- | --- | --- |
| `radius` | 0 (automatic, about 1/80 of the working long side) | 1–32 | Window size on the working grid; larger reaches further from a misplaced mask edge |
| `epsilon` | 0.001 | 0.000001–0.1 | How much colour change counts as an edge; smaller follows finer detail and more noise |
| `band` | 0.3 | 0.05–0.5 | Soft zone around alpha 0.5 after filtering |
| `maxSide` | 512 | 64–1024 | Working grid size; the result is always full size |
| `foreground` | true | boolean | Clean edge colours in `apply` |

A 1600 × 1200 photo takes about 0.3 s on a laptop CPU in Node. It is a filter, not a matting model: strands the segmenter dropped entirely do not come back, and hair against a background of the same colour and see-through fabric stay hard.

## Interactive 3D scenes

Install the optional reviewed peer in the host: `npm install --save-exact three@0.186.1`. TypeScript hosts can install `@types/three@0.186.0` for its declarations. Nothing is fetched by the scene engine itself. Public entry points are `scene-3d` for pure input/settings helpers and `scene-3d-runtime` for the browser renderer. The root manifest entry does not import Three.js.

```js
import { scene3DRecipeSettings } from './src/scene-3d.mjs';
import { createScene3DStage } from './src/scene-3d-runtime.mjs';

const recipe = scene3DRecipeSettings('scene-lighting', {
  demo: 'architecture', lighting: 'sunset', finish: 'original',
  view: 'iso', focalLength: 50, exposure: 120
});
const stage = await createScene3DStage(mountedContainer, recipe.settings, {
  signal: controller.signal, onError: message => showError(message)
});
stage.camera(recipe.camera);
// A selected self-contained file only; never pass a URL.
await stage.importGLB(await glbInput.files[0].arrayBuffer(), glbInput.files[0].name);
const png = await stage.png();
const recipeJson = stage.configuration();
// Call stage.dispose() on route/dialog close; this releases GPU objects and controls.
```

`createScene3DStage()` loads the installed optional peer only when called. A host that already bundles reviewed Three modules can avoid another module loading boundary with synchronous `createScene3DStageWithRuntime(container, settings, onError, { THREE, OrbitControls, GLTFLoader, RoomEnvironment })`. `loadScene3DRuntime()` exposes the same optional peer loader. The [interactive example](../examples/interactive/README.md) demonstrates local dependency injection.

The controller supports `update(settings)`, `demo('sculpture'|'product'|'architecture')`, `camera('isometric'|'front'|'side'|'top')`, `fit()`, `zoom('in'|'out')`, `importGLB(bytes, name)`, `png()`, `configuration()` and `dispose()`. Procedural demos contain original sculpture, headphone and architectural geometry. Materials can remain original or use ceramic, metal or clay; light presets are studio, sunset and neon. Lens controls use real 24–100 mm focal lengths. A portable recipe uses `finish`, `view` and exposure in 25–200 percent; `scene3DRecipeSettings` maps them to material, camera and renderer settings. Saved free-text subject/material fields remain compatible.

`validateAgentGLB()` runs before the glTF loader. It accepts one static embedded scene up to 20 MiB with 300,000 visible vertices, 128 primitives and 256 nodes. It validates accessor storage, indices, finite coordinates and a usable visible scene. Up to eight embedded PNG/JPEG images share a 16-megapixel budget and a 4096-pixel side limit. External/data URLs, compressed decoders, instancing, skins, morph targets and animations are rejected. A failed or late import preserves the prior scene or releases its unused result.

The renderer caps pixel density, renders manual previews only on change, and suspends turntable motion when hidden, offscreen or reduced motion is requested. The scene recipe contains settings and camera state, not imported GLB geometry: keep the original model with it. `dispose()` releases geometry, materials, textures, decoded bitmaps, render targets, the renderer and listeners.

### Gaussian splats

`@optimai/creative-agents/splat` opens a captured 3D scene, a Gaussian splat, on the device with no dependency, model or upload. It reads the `.ply` a 3D Gaussian Splatting trainer writes (binary little-endian; colour from the first spherical-harmonic term, opacity through a sigmoid, scales from their logs, rotations normalised), a coloured point-cloud `.ply` (drawn as small round splats sized from the cloud's own spacing) and the compact 32-byte `.splat` layout most web viewers read.

```js
import { readSplatFile, reduceSplats, splatBounds, splatOrbitCamera, renderSplats, writeSplatFile } from '@optimai/creative-agents/splat';

const splats = readSplatFile(await fileInput.files[0].arrayBuffer());
const preview = reduceSplats(splats, 150_000);           // the most visible splats, in their original order
const camera = splatOrbitCamera(splatBounds(preview), { yaw: 30, pitch: 15, up: '-y' });
const pixels = context.createImageData(640, 400);
renderSplats(preview, pixels, camera, { background: '#151719', signal });
context.putImageData(pixels, 0, 0);
const smaller = new Blob([writeSplatFile(splats)]);     // 32 bytes a splat; a full trainer .ply holds 248
```

Every number is checked before anything is drawn: at most 256 MB and 2,000,000 splats, a 16 KB PLY header with no list properties, finite positions within ±1,000,000 and the vertex element first. Errors say what to export instead. `splatBounds` returns the 2nd–98th percentile box, so a few stray floaters do not shrink the scene to a dot. `splatOrbitCamera` orbits that box; `up: '-y'` (the default) is the usual trainer convention, and yaw 0 then looks along +z like the capture camera. Use `'y'`, `'z'` or `'-z'` for other tools.

`renderSplats` is a CPU preview for thumbnails, cards, poster frames and Node: it projects each splat's 3D covariance to a screen ellipse, sorts by depth and composites front to back. It returns how many splats it drew and skipped. It draws the base colour only; view-dependent colour (`harmonics` says how many coefficients a file carried) is dropped.

For a viewer with a yaw slider, read the file once and redraw from the prepared splats:

```js
import { prepareSplatPreview, drawSplatPreview, SPLAT_VIEWS } from '@optimai/creative-agents/splat';

const preview = prepareSplatPreview(bytes, { budget: 120_000 }); // read + reduce + floater-proof bounds, once
drawSplatPreview(canvas, preview, { ...SPLAT_VIEWS.isometric, yaw: slider.valueAsNumber, up: '-y', background: '#151719' });
```

`prepareSplatPreview` returns the reduced `splats`, their `bounds`, the file's `count`, how many are `shown`, and its `format`, `shade` and `harmonics`. `drawSplatPreview` draws at the canvas's own size into any 2D canvas (an `OffscreenCanvas` works too) and returns the render counts plus `ms`. Shrink the canvas for a quick draft while a slider moves, then redraw at full size when it stops. `SPLAT_VIEWS` names the four turntable views (`isometric`, `front`, `side`, `top`) that match the 3D stage's camera buttons.

#### Live splats on the GPU (optional Spark peer)

The still above needs nothing. For a splat you can orbit at full frame rate, the 3D stage hands it to [Spark](https://sparkjs.dev/) (MIT, World Labs), an optional pinned peer: `npm install --save-exact @sparkjsdev/spark@2.4.0`. Spark 2.4 needs `three >=0.180.0`, which the pinned `three@0.186.1` meets. It has no install script and no dependencies, and its module (WASM inlined) is about 2.7 MB minified, roughly 1 MB gzipped, so load it only when a splat arrives.

```js
import { createScene3DStage } from '@optimai/creative-agents/scene-3d-runtime';
const stage = await createScene3DStage(container, settings);
const spark = await import('@sparkjsdev/spark');                 // or let importSplat load the peer itself
const result = await stage.importSplat(bytes, file.name, { spark, budget: 150_000 });
// → { name, count, shown, format, shade, up: '-y' }; orbit, camera(), zoom(), fit(), turntable and png() now draw the splat on the GPU
stage.splatUp('z');                                              // which capture axis points up; the camera refits
```

`importSplat` validates and budgets the bytes with `prepareSplatPreview` first (pass a preview you already made to skip the second read), so Spark only ever parses the compact `.splat` this package wrote: never the raw file, never a URL. The subject is turned upright (`up` defaults to `-y` for trainer captures and `y` for point clouds), scaled to the stage and stood on the floor. Splats keep the light they were captured in, so lighting presets and material overrides do not apply. A newer import, a demo or `dispose()` cancels a pending import, and a Spark failure leaves the previous subject in place. When the peer is missing, `importSplat` throws an install message: catch it and keep the `drawSplatPreview` still. A host that bundles Spark can pass it once as `Spark` in the runtime given to `createScene3DStageWithRuntime`. `configuration()` records the splat's `count`, `shown`, `format` and `up`, not its data.

## Camera effects and face-driven avatars

`camera-runtime`, `camera-renderer`, `camera-tracking` and `camera-worker` are reusable public modules that import no Studio services. The host owns camera permission, selected media decoding, its render loop, snapshot/recording UI and any subsequent handoff. Basic clean/neon/prism/duotone/film canvas effects and the original avatar demo do not require a face-model download. Film, Neon and Duotone colour the pixels themselves (no `ctx.filter`): on the CPU within a 640×360 budget, or as a LUT on a shared `gpu-pixels` processor through `createCameraLookRenderer({ pixels })`; see [the camera guide](./CAMERA.md). Halo anchoring and face-driven avatar controls use a local Face Landmarker worker.

```js
import { cameraRecipeSettings, createCameraLease, createFaceRigSmoother, faceRigAt } from './src/camera-runtime.mjs';
import { createCameraAvatar, drawCameraEffect, drawFaceHalo } from './src/camera-renderer.mjs';
import { createFaceTracker } from './src/camera-tracking.mjs';
import { loadVisionModelBuffer } from './src/vision-runtime.mjs';

const settings = cameraRecipeSettings('avatar-stage', { look: 'orbit', mirror: 'yes' });
const bytes = await loadVisionModelBuffer('face-reference', { signal: controller.signal });
let latestFace = null;
const tracker = await createFaceTracker(bytes, {
  workerFactory: () => new Worker(new URL('./camera-worker.mjs', import.meta.url), { type: 'module' }),
  wasmBaseUrl: new URL('./vision-assets/1.1.0', location.href).href,
  signal: controller.signal, onFace: frame => { latestFace = frame; }, onError: showError
});
const avatar = createCameraAvatar(avatarCanvas, settings.look, { THREE });
const lease = createCameraLease();
// Wire this to the user's Start camera button, not model preparation.
const stream = await lease.start(() => navigator.mediaDevices.getUserMedia({
  video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false
}));
if (stream) video.srcObject = stream;
// In your visible preview loop, first draw video into an unmirrored <=1280×720 input canvas:
tracker.submit(sourceCanvas, performance.now()); // At most one frame in flight; inference stays in worker.
const now = performance.now(); // Create one smoother per preview: const smoother = createFaceRigSmoother();
avatar.render(smoother.next(faceRigAt(latestFace, now, settings.mirror), now));
// Close/hidden/cancel: tracker.dispose(); avatar.dispose(); lease.close(); cancelAnimationFrame(loop);
```

The host's same-origin worker entry imports its pinned MediaPipe bundle and calls `installCameraWorker(vision)`. `loadVisionModelBuffer('face-reference')` gives cache-first verified bytes, which `createFaceTracker` transfers to the worker and the worker checks again. The processing canvas is 640 × 360, and the pipeline keeps one bitmap/inference in flight at a 100 ms interval. Missing or stale faces return neutral rig values rather than a previous person's motion.

`drawCameraSource` cover-crops, `drawCameraEffect` draws the selected filter and `drawFaceHalo` draws landmark-aligned graphics. `faceRigFromFrame`, `faceRigAt` and `createFaceRigSmoother` map bounded transform/blendshape data into an original procedural avatar. Mirroring is applied after inference. Live camera access needs HTTPS/localhost and explicit browser permission ([getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)). Face Landmarker calls are synchronous, so this implementation follows [Google's Web Worker recommendation](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js).

The camera engines render canvases, not a finished recording. A host can capture snapshots or run a browser-supported `MediaRecorder` on the canvas stream, with its own duration and size limits. No microphone track is requested. These effects are not identity face swaps, emotion detection or a guarantee of frame-rate on every device. Stop all camera tracks when the workspace closes or becomes hidden, including late permission responses, which `createCameraLease` handles.

### Landmark smoothing

Raw face and pose landmarks jitter at rest, and a fixed low-pass lags behind fast turns. `landmark-filter` implements the [One-Euro filter](https://gery.casiez.net/1euro/) (Casiez, Roussel and Vogel, CHI 2012), whose cutoff rises with the signal's speed. It runs anywhere, including Node.

```js
import { createOneEuroFilter, createOneEuroVectorFilter } from '@optimai/creative-agents/landmark-filter';

const x = createOneEuroFilter({ minCutoff: 1, beta: .5 });
x.filter(rawX, performance.now()); // timestamps in ms; cutoffs in Hz

// 33 pose landmarks × (x, y, z): each landmark adapts to its own 3D speed.
const pose = createOneEuroVectorFilter(33 * 3, { minCutoff: .8, beta: 2, stride: 3 });
const smoothed = pose.filter(flatLandmarks, performance.now());
```

`minCutoff` sets stillness at rest (lower is steadier), `beta` how quickly the cutoff opens with speed (higher lags less) and `dCutoff` smooths the speed estimate. With `stride`, components are grouped into points that adapt to their Euclidean speed. The first sample passes through unchanged. A repeated or earlier timestamp, or a non-finite value, holds the previous output. `reset()` starts over, for example after the subject changes.

`createFaceRigSmoother()` in `camera-runtime` applies this to a `FaceRig`. Head rotation (yaw, pitch, roll) adapts to its combined angular speed; each expression coefficient adapts on its own, so a blink closes fully without unlocking the jaw. Tune with `{ pose, expression }` over the `FACE_RIG_FILTER` defaults. The output stays within the range of its inputs. `smoothFaceRig(current, target, elapsedMs)`, a fixed 80 ms moving average, remains available.

## Local Ollama writing

Import `@optimai/creative-agents/agent-runtime` in a bundler or `./src/agent-runtime.mjs` directly. The runtime uses native fetch and accepts only a literal loopback HTTP Ollama endpoint (`127.0.0.1` or `[::1]`), defaulting to `http://127.0.0.1:11434`. It rejects remote URLs, DNS hostnames including `localhost`, credentials, query strings, redirects and cloud model identifiers. It first checks the installed model list and model metadata, then requests [schema-constrained generation](#constrained-writing-output). It validates the returned document and allows one bounded repair attempt for malformed model output. There is no automatic model download, fallback to a paid remote provider or proprietary Studio dependency.

```js
import { getLocalModelStatus, runCreativeAgent } from './src/agent-runtime.mjs';

const controller = new AbortController();
const status = await getLocalModelStatus({ signal: controller.signal });
if (!status.available) throw new Error('Start your local Ollama service first.');
console.log(status.models.map((entry) => entry.name));

// Choose a name from the installed-model list, for example from your UI selector.
const model = modelSelect.value;
const document = await runCreativeAgent({
  templateId: 'story-seed',
  values: { form: 'manga', style: 'manga', audience: 'all ages' },
  brief: 'An explorer helps a lost cloud find its way home.',
  model,
  signal: controller.signal
});
console.log(document.title, document.summary, document.sections);
// AbortController cancels the inference request.
// document.studioPrompt can be reviewed before a separate Studio handoff.
```

The result contains a title, summary, sections with headings and body text, a reviewed Studio prompt, model name, provider and template ID. Treat model output as plain untrusted text; do not evaluate it or render it as raw HTML. Run only one local model job at a time and let users stop it.

Eligible installed models must support local completion and have a reported size of at most 8 GiB. Cloud and embedding-only models are excluded. The runtime checks eligibility before sending a generation request.

Storyboard Builder writes a purpose, action, visual treatment, framing, dialogue and sound direction for every scene; Prompt Branches a shared premise, a complete prompt and an explanation of the difference for every alternative. The SDK validates these fields, numbers them and formats them as labeled lines. Explicit art direction must remain in every scene or prompt, and branches retain a supported paired-cast premise. Users should still review the result before production.

### Constrained writing output

Every writing runtime decodes against the writing contract's JSON Schema, so a model can only emit what the schema admits: Ollama 0.5 and later receive it as `format` (llama.cpp grammar), WebLLM as `response_format.schema` (XGrammar) and the browser's built-in model as `responseConstraint`. Ollama older than 0.5 falls back to JSON mode, with the schema kept in the prompt, and the result says which happened in `decoding` (`'schema'` or `'json'`).

`prepareCreativeAgentTask` returns two schemas. `task.schema` is the prompt-facing form (a plain `items` list). `task.decodingSchema` is what the decoder gets: Cast Notes, Style Brief and Story Seed have one `prefixItems` slot per fixed heading, so headings cannot be reordered, repeated or skipped. Every text maximum is fitted to the artifact budget, so the longest draft the schema admits still fits it (`task.fitsBudget`). Checks the decoder cannot express, such as repeated sentences, the requested art direction and named subjects, still run in the validator, with the one repair.

If a runtime refuses to compile the per-position schema (Ollama answers with a schema or grammar error; WebLLM or the built-in model throws before writing anything), the run retries once with `task.schema`. Other failures are not retried. The `writing-schema` subpath exposes the same pieces for your own backend:

```js
import { prepareCreativeAgentTask } from '@optimai/creative-agents/agent-runtime';
import { checkConstrainedSchema, maxJsonLength, writingFormat } from '@optimai/creative-agents/writing-schema';

const task = prepareCreativeAgentTask({ templateId: 'style-brief', brief: 'A lighthouse keeper befriends a storm.' });
checkConstrainedSchema(task.decodingSchema);   // [] — portable subset, every text and list bounded
maxJsonLength(task.decodingSchema);            // longest JSON the decoder can emit
const { format } = writingFormat(task, { provider: 'ollama', version: '0.12.3' }); // POST /api/chat { format, … }
```

`checkConstrainedSchema` names anything a grammar engine may ignore or refuse (keywords outside `CONSTRAINED_SCHEMA_KEYWORDS` such as `pattern`, text without `maxLength`, lists without `maxItems`, open objects, optional properties, `items` next to `prefixItems`). `singleSectionSchema(schema, overrides)` reduces a writing schema to one section, which is how long storyboards are written scene by scene in the browser.

The recipe's `network: "none"` and `execution: "declarative"` describe the **recipe's privileges**: it cannot supply code, choose remote endpoints or grant itself access. The trusted host may explicitly download the fixed browser model assets or perform validated loopback inference. A host that supplies a `baseUrl` must still use a validated local endpoint. `fetchImpl` exists for controlled tests and dependency injection, not to enable an untrusted recipe to choose its own transport.

## Video export with WebCodecs

Install the optional reviewed peer in the host: `npm install --save-exact mediabunny@1.62.1`. The SDK never imports it; the host passes the module to `probeVideoExport({ mediabunny })` and `encodeCanvasVideo({ mediabunny })`, so a bundle without it still offers the MediaRecorder path. mediabunny is licensed under the Mozilla Public License 2.0 (file-level copyleft), not MIT: using it unmodified as a dependency keeps your own code under your license, but changes to its files must be shared under MPL-2.0. The SDK does not vendor or redistribute it.

WebCodecs needs a secure context and `VideoEncoder`, `VideoFrame` and, for sound, `AudioEncoder`. Encoder support differs by browser and platform (some builds lack H.264 or AAC), which is why the probe tries several codecs and containers and always reports the recorder fallback. See [export video](./host-integration.md#export-video-with-webcodecs-or-the-recorder) for the host flow.

## Depth to 2.5D parallax

`@optimai/creative-agents/depth` turns one photo into a slow camera move through its own layers, entirely on the device. It is the local engine behind the `depth-motion` recipe: its `camera` (locked, slow push, orbit, tracking, handheld) and `depth` (subtle, medium) fields drive the move.

| Step | Export | What it does |
| --- | --- | --- |
| Depth from a model | `createDepthEstimator({ ort })` or `({ transformers })` | Depth Anything V2 Small on the optional peer `onnxruntime-web@1.31.1` (the SDK does the resize and normalize itself: `depthInputSize`, `depthInputTensor`) or on `@huggingface/transformers@4.3.2`; WebGPU with fp16 weights (49.6 MB) when available, otherwise WebAssembly with q8 weights (27.3 MB) (`depthModelPlan`). `isDepthModelCached` says whether the planned weights are already stored |
| Depth without a model | `guessDepth(pixels)` | A stand-in for a preview before the download: lower and busier reads as nearer. `source: 'guess'` |
| The move | `depthMotionSettings(values)`, `depthCameraAt(settings, t)`, `depthOverscan` | The recipe's camera as a view per moment, and the scale-up that keeps borders out of frame |
| The frame | `createParallaxRenderer(pixels, depth).render(view)` | Warps the photo by its depth: near layers move and grow more than far ones, foreground edges stay whole, uncovered areas stretch from their neighbours |
| The clip | `createDepthMotionClip({ image, depth, values })` | `draw(index, frames)` onto a canvas, ready for [`exportCanvasVideo`](#video-export-with-webcodecs) |

```js
import * as ort from 'onnxruntime-web';
import { createDepthEstimator, createDepthMotionClip, guessDepth } from '@optimai/creative-agents/depth';
import { exportCanvasVideo, probeVideoExport } from '@optimai/creative-agents/video-export';

const pixels = ctx.getImageData(0, 0, width, height);
const estimator = await createDepthEstimator({ ort, onProgress: event => show(event) }).catch(() => null);
const depth = estimator ? await estimator.estimate(pixels) : guessDepth(pixels);
const clip = createDepthMotionClip({ image: pixels, depth, values: { camera: 'orbit', depth: 'subtle' } });
const plan = await probeVideoExport({ width: clip.width, height: clip.height });
const video = await exportCanvasVideo({ probe: plan, canvas: clip.canvas, frames: 120, fps: 30, render: frame => clip.draw(frame, 120) });
clip.close();
```

Depth maps are `{ width, height, data: Float32Array }` with 0 = far and 1 = near. They are relative (the model predicts disparity), not distances. `normalizeDepth` stretches any map to that range and `depthToPixels` draws it in grey.

**The model is pinned and verified.** `DEPTH_MODEL` names one commit of `onnx-community/depth-anything-v2-small` with the byte size and SHA-256 of every weight file and the Git blob id of both config files. Any other revision or unlisted ONNX file throws `unverified-model` instead of downloading. With `{ ort }`, the SDK downloads and checks the weights through `createVerifiedModelCache` and hands the bytes to `ort.InferenceSession.create`; if WebGPU fails to start it falls back once to WebAssembly with the q8 weights, unless you asked for `device: 'webgpu'`. Set `ort.env.wasm.wasmPaths` to where you serve ONNX Runtime's WASM files; bundlers cannot follow its dynamic WASM imports. With `{ transformers }`, the same cache is installed as transformers.js's custom cache (no credentials, byte-capped, stored by hash); other URLs go to the cache the host had set. The estimator also turns off transformers.js's local-model lookup and its own browser cache. A host with its own pipeline can pass it as `{ pipeline }`; its results report `source: 'host'`.

**Licenses and peers.** Depth Anything V2 Small is Apache-2.0. The Base, Large and Giant sizes are CC-BY-NC-4.0 (non-commercial) and are deliberately not offered. Prefer `npm install --save-exact onnxruntime-web@1.31.1` (MIT, no install script, no native packages; the browser needs one 29.5 MB WASM file). `@huggingface/transformers@4.3.2` (Apache-2.0) also works, but it installs `onnxruntime-node` (about 300 MB, with an install script) and `sharp` for its Node.js side. The SDK never imports either peer.

**Measured** in headless Chrome on a 10-core Mac with one-thread WebAssembly: 0.7 s to re-verify and load a stored copy, and 7.8 s to read one 1280×720 photo.

**Limits.** The model sees at most 1024 px on the long side (`DEPTH_LIMITS.inputSide`) and the renderer works at the photo's own size up to 16 megapixels. A frame took about 20 ms of CPU at 640×384 and 50 ms at 1280×768 on the same Mac, so preview small and leave full size to export. A depth warp cannot see behind things: large camera moves smear the edges of uncovered areas.

## Local asset search

`@optimai/creative-agents/asset-search` finds a shot among a creator's own images by how it looks and what it is called, on the device, with no model and no upload: *the red car*, *dark and moody portrait*, *black and white, without sky*.

| Step | Call | What it does |
| --- | --- | --- |
| Read a picture once | `readImageFeatures(image, width, height)` or `describeImage(rgba, w, h, { aspect })` | A small, storable signature from a ≤ 64 px thumbnail: each of 12 plain color families' share of the picture (per pixel in OKLab) and how light it is there, plus lightness, contrast, colorfulness, warmth and shape. `null` when pixels can't be read (a cross-origin image), so the asset is still found by name |
| Understand the words | `parseAssetQuery(text)` | Color words and their synonyms (*crimson*, *navy*, *golden*), *light*/*dark* before a color, tones (*dark*, *bright*, *black and white*, *vibrant*, *muted*, *warm*, *cool*, *high contrast*) and shapes (*portrait*, *landscape*, *square*, *panorama*); everything else is a word to match in names, tags and captions |
| Keep and rank | `createAssetIndex()` → `add`, `search`, `remove`, `toJSON`; `loadAssetIndex(saved)` | Ranked results with the labels each asset matched (`['red', 'car']`) and the words nothing matched (`unmatched`), so a UI can say what it could not use instead of pretending |

```js
import { createAssetIndex, readImageFeatures } from '@optimai/creative-agents/asset-search';

const index = createAssetIndex();
for (const file of files) {
  const bitmap = await createImageBitmap(file);
  index.add({ id: file.name, name: file.name, features: readImageFeatures(bitmap, bitmap.width, bitmap.height) });
  bitmap.close();
}
const { results, unmatched } = index.search('the red car');
// results: [{ id, name, score, matches: ['red'] }, …]; unmatched: ['car'] unless a name or tag says "car"
```

**How it ranks.** Each color, tone and shape hint and each matched word scores 0–1 and the asset's score is their mean. A color counts from 1% of the picture and is full strength at 20%. *no red* scores pictures with little or no red; *-garden* and *without garden* leave out every asset whose name, tags or caption has the word. A word no asset has is reported in `unmatched` and lowers no score. An empty query lists every asset in the order added.

**Embeddings.** The same index takes vectors from any image–text embedding model (CLIP-style: one vector per image, one per query). Name the model (`createAssetIndex({ model: 'name@revision' })`), add each image's `vector`, and search with the query's: `index.search('a cat asleep', { vector })`. Cosine similarity is blended with the hints (`vectorWeight`, default 0.7, or 0.4 for searches made only of look words), results gain `similarity`, and nothing is `unmatched`. Vectors are normalized and must all have one length. `toJSON()` stores them as base64 float32; `loadAssetIndex(saved, { model })` drops vectors made by any other model, so they are never compared with new ones, and those assets stay searchable by look and name.

**Limits.** At most 5,000 assets per index, 2,048-number vectors, 200-character queries and 16 hints and words. Signatures are about 0.5 KB each as JSON. Look search understands color, tone and shape only; it cannot tell a car from a tomato. For that, add meaning.

### Search by meaning

`@optimai/creative-agents/asset-embedder` adds what look search cannot do: *a fox carrying a lantern*, *a train station platform in summer*, *a sneaker*. It runs Google's SigLIP base model (patch 16, 224 px, Apache-2.0) on the device through the same optional `onnxruntime-web@1.31.1` peer as depth.

```js
import * as ort from 'onnxruntime-web';
import { createAssetIndex } from '@optimai/creative-agents/asset-search';
import { createAssetEmbedder, siglipMatchChance } from '@optimai/creative-agents/asset-embedder';

const embedder = createAssetEmbedder({ ort, onProgress: ({ part, loaded, total }) => show(part, loaded / total) });
const index = createAssetIndex({ model: embedder.index });
index.add({ id: 'p1', name: file.name, features, vector: await embedder.embedImage(pixels) });   // pixels: { width, height, data }
const query = 'the shot with the red car';
const { results } = index.search(query, { vector: await embedder.embedText(query), calibrate: siglipMatchChance });
```

| Piece | Call | What it does |
| --- | --- | --- |
| Pinned model | `SIGLIP_MODEL` | One commit of the ONNX export `Xenova/siglip-base-patch16-224`, with the size and SHA-256 of each encoder file and the Git blob id of `tokenizer.json`; `index` names its vectors in an asset index |
| Download plan | `assetEmbedderPlan()`, `isAssetEmbedderCached()` | Pictures on WebGPU with q4f16 weights when the browser has it (54.6 MB), otherwise WebAssembly with q8 (99.5 MB); searches on WebAssembly with q8 (111.5 MB + 2.4 MB tokenizer). 168 MB in all with WebGPU, 213 MB without |
| The embedder | `createAssetEmbedder({ ort })` → `prepare`, `embedImage`, `embedText`, `ready`, `plan`, `dispose` | Lazy: nothing downloads until `prepare('vision' \| 'text')` or the first embed, and each half downloads on its own, so indexing pictures never fetches the text half. Unit-length 768-number vectors |
| Text | `createSiglipTokenizer`, `canonicalSiglipText` | SentencePiece Unigram (Viterbi) with UTF-8 byte fallback, SigLIP's lowercase/no-punctuation canonicalization and fixed 64-token padding; searches are written into `a photo of {}` |
| Pictures | `siglipImageTensor` | Squashes to 224 × 224 and scales to −1…1 |
| Scores | `siglipMatchChance` | SigLIP's own sigmoid match probability for a cosine, `sigmoid(117.33 × cosine − 12.93)` |

**How meaning and looks combine.** Pass `calibrate: siglipMatchChance` to `search`. Each picture's match chance counts relative to the best one in the index, blended with the look and name hints (`vectorWeight`: 0.7 by default, 0.4 when every word is a color, tone or shape word). `similarity` on each result is the raw cosine; `siglipMatchChance(similarity)` is a 0–1 chance a UI can show.

**The weights are pinned and verified** by `createVerifiedModelCache`, exactly as for depth. If a half fails to start on WebGPU it moves once to WebAssembly with q8 weights, unless you asked for that half's `device: 'webgpu'`. `assetEmbedderPlan` refuses q8 on WebGPU, which returned the same vector for every picture in ONNX Runtime Web 1.31.1. Calls queue one at a time across both halves, because its WebGPU backend refuses overlapping runs of different sessions. Errors are `AssetEmbedderError` with a stable `code`.

**Measured** in headless Chrome on a 10-core Mac, with 20 illustrated scenes and 12 plain searches: the right picture came first for 12 of 12. Pictures took 108 ms each on WebGPU (0.9 s on WebAssembly) and searches about 0.3 s.

**License.** SigLIP's weights are Apache-2.0 (Google). The ONNX export repository states no licence of its own; credit Google's Apache-2.0 notice wherever you list third-party models.

## Run a standalone agent from the command line

Choose an eligible model already installed in your Ollama service. These commands perform real local inference and print the validated artifact as JSON. `--agent` and `--manifest` are mutually exclusive; `--model` is always explicit. A manifest supplies its own approved settings and creative brief, with optional additional direction from `--brief`.

```sh
npm run run -- --agent story-seed --model qwen3.5:2b --brief "An explorer helps a lost cloud find its way home."
npm run run -- --manifest agents/cloud-companion/agent.json --model qwen3.5:2b
```

For a local Ollama service on another port, the host can set `OPTIMAI_OLLAMA_URL`. The Node SDK honors this host setting when `baseUrl` is omitted; an explicit `baseUrl` takes precedence. The CLI and MCP adapter pass the same configuration through the literal-loopback validator. A browser does not read host environment variables, and an endpoint cannot be supplied by a recipe or point at a remote provider.

```sh
OPTIMAI_OLLAMA_URL=http://127.0.0.1:11435 npm run run -- --agent style-brief --model qwen3.5:2b --brief "A warm, illustrated cloud adventure."
```

Use `node scripts/run.mjs ...` or `npm --silent run run -- ...` when a program needs only JSON on stdout, without npm's command banner. Errors are structured JSON on stderr. Ctrl+C cancels the inference request. The run command does not download a model or write a generated artifact unless you intentionally redirect its output.

The smoke command runs all five writing agents in turn with public example text and validates each artifact. It stops with an error if an agent fails; it does not fabricate a successful result. `--report` writes only a specifically requested new JSON file and refuses to overwrite an existing one.

```sh
OPTIMAI_OLLAMA_URL=http://127.0.0.1:11435 npm run smoke -- --model qwen3.5:2b --report /absolute/path/to/new-agent-smoke-report.json
```

`npm test` needs no Ollama installation or model: the CLI and MCP tests start a mock HTTP provider on an ephemeral literal-loopback port, which a sandbox must permit.


## MCP

The stdio adapter is documented in [the MCP guide](./mcp.md). It implements protocol version `2025-11-25`. Preparing a recipe does not execute a Studio workflow; only an explicit writing run with a selected installed model invokes local inference.

## MediaPipe worker packaging

For MediaPipe 1.1.0, copy `vision_bundle.mjs` next to the pinned WASM assets and import that same-origin bundle inside the local worker with your bundler's dynamic-import-ignore option: a bundler that rewrites the module's variable WASM import can fail at runtime even when the build succeeds. Install the worker handler before dispatching inference, or queue the first message until it is ready.

The worker entry:

```js
import * as vision from '/vision-assets/vision_bundle.mjs';
import { installVisionWorker } from './src/vision-processor.mjs';
installVisionWorker(vision);
```

## Compatibility and troubleshooting

| Symptom | Check |
| --- | --- |
| Canvas preview fails | Serve the repository over localhost; use a real PNG, JPEG or WebP within the documented pixel limits. |
| Browser writer is unavailable | Check secure context, WebGPU with `shader-f16`, workers and available GPU memory. No remote fallback is enabled. |
| Vision says a model is missing | Check selected-agent setup progress, or use Download after Data Saver/manual setup. Cache-only loading cannot download it. |
| Ollama is unavailable | Start the service outside this SDK and use a literal-loopback endpoint. `localhost` is deliberately rejected by the Node runtime. |
| A writing run fails validation | Try a shorter brief or another eligible installed model. Invalid output is reported after one bounded repair attempt. |
| CLI reports unknown arguments | Use `node scripts/run.mjs --help` and `node scripts/smoke.mjs --help`; scaffold usage is `npm run create -- my-agent --template story-seed`. |

Model quality depends on the task and device. Tests cover orchestration, contracts, resource cleanup and controlled provider responses; they are not a benchmark of every GPU or model's creative quality.
