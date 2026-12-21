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

The engine accepts actual local `File` objects only. PNG, JPEG and WebP signatures are checked before decoding; URLs, SVG and other file formats are rejected. Each file and exported PNG is limited to 20 MiB, images to 4096 pixels on either side, and retained decoded images and output canvases to 16 million pixels. Image Grid supports up to eight files within that combined pixel limit; the other processors use one. The engine cleans up bitmap, canvas and temporary object URL resources on success, failure and cancellation. The consumer owns and must revoke any URL it creates from the returned Blob.

| Operation | Settings |
| --- | --- |
| `image-filter` | `preset`: original, noir, warm, cool or punchy; `intensity`: 0–100; `colorEngine`: pixel or css; `seed`: 0–4294967295 for grain ([pixel color grade](#pixel-color-grade)); `film`: none, golden, teal-amber or matte; `lut`: `.cube` text ([LUTs and film looks](#luts-and-film-looks)) |
| `image-resize` | `width`, `height`: positive integers up to 4096; `ratio`: original, 1:1, 16:9, 9:16 or 4:5; `fit`: cover or contain; `crop`: smart or center; `background`: hex color |
| `image-grid` | `columns`: 1–4; `gap`: 0–80 pixels; `crop`: smart or center; `background`: hex color |
| `type-overlay` | `title`: 1–300 characters; `fontSize`: 12–240; `color`: hex color; `position`: top, center or bottom; `ink`: readable, image or exact ([readable titles](#readable-titles-and-image-palettes)) |

For a fixed resize ratio, width determines height when supplied; supplying only height determines width. With the original ratio, a single supplied side preserves the source proportions, while supplying both sides creates that exact canvas. The cover or contain setting determines how the image fits this canvas. Cover fits use [focus-aware cropping](#focus-aware-cropping) unless `crop` is `center`. The color finish grades every pixel itself and needs no browser color-filter support. Rendering and PNG encoding run in the browser; Node tests use controlled canvas and image fixtures to verify the real exported engine, validation, geometry and resource cleanup.

### Composition workspaces

```js
import { CANVAS_LAB_AGENTS, runCanvasLab } from './src/canvas-lab.mjs';

const controller = new AbortController();
const output = await runCanvasLab(CANVAS_LAB_AGENTS['poster-lab'], [], {
  title: 'EXPLORE\nSOMETHING NEW', color: '#c6f87d', ratio: '4:5', treatment: 'editorial'
}, controller.signal);
```

`mockup` creates a phone, desktop or gallery frame from one image. `bento` fits up to eight images into an asymmetric layout. `blend` and `transition` require exactly two images and use `mix: 0–100`; `transition` draws a real [still transition](#still-transitions) at that time rather than a crossfade. `palette` pulls one image's [color palette](#color-palettes) with `count` and `sort`. `glitch` draws a [seeded glitch](#seeded-glitch) on one still image with `amount: 0–100`, an `effect` and a `seed`. `print` turns one still image into a [print look](#print-looks) with a `look`, `scale`, `amount`, `seed`, an ink `color` and riso `inks`. `poster` and `letter` accept one optional background image and a plain-text title of 1–180 characters. Ratios are 1:1, 4:5, 16:9 and 9:16; output width is 1200 pixels. Each image retains the signature and size checks of the original processor, and retained normalized inputs share a 16-million-pixel budget. Pending decode and export can be cancelled; late bitmaps and temporary canvases are disposed. Every image these compositions cover, crop or frame uses [focus-aware cropping](#focus-aware-cropping); pass `crop: 'center'` for a classic centred fit. Poster and letter titles use [readable ink](#readable-titles-and-image-palettes) by default; pass `ink: 'exact'` to draw `color` unchanged. Titles are set in [balanced lines](#balanced-titles) with optical tracking and leading. These tools export PNGs, not video or model-generated artwork.

### Focus-aware cropping

A cover fit can only slide its crop along one axis, so a centred crop often cuts off an off-centre subject. Each image is analysed once from a thumbnail of at most 96 pixels on its long side, about a millisecond of work on a recent laptop. Two signals are combined:

- **Detail**: Sobel gradient magnitude of luminance.
- **Distinctiveness**: OKLab distance from the image's mean color, after the frequency-tuned salient-region method of Achanta et al., 2009.

The crop then moves toward the window that holds the most interest near its centre. A small centre prior breaks ties. Transparent pixels score zero. The analysis has no model, network, face recognition or skin-tone heuristic. Flat images, matching aspect ratios and environments that cannot read canvas pixels keep the centred crop, so the result is never worse than a plain cover fit.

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

`@optimai/creative-agents/reframe` turns a landscape clip into a 9:16, 4:5 or 1:1 one that follows the subject. It plans on small thumbnails, so a host samples the video (ten frames a second at 96 pixels wide is plenty), plans once and then draws every full frame with one `drawImage`.

```js
import { planReframe, reframeOutputSize, reframeWindowAt, drawReframedFrame } from '@optimai/creative-agents/reframe';

// frames: [{ time, data, width, height }], RGBA thumbnails read from the video at 10 fps
const plan = planReframe(frames, { aspect: '9:16', sourceWidth: video.videoWidth, sourceHeight: video.videoHeight });
const size = reframeOutputSize(video.videoWidth, video.videoHeight, '9:16'); // { width: 608, height: 1080 } for 1080p
canvas.width = size.width; canvas.height = size.height;
drawReframedFrame(canvas.getContext('2d'), video, reframeWindowAt(plan, video.currentTime));
```

Each frame names a target on the axis the crop can slide along. An explicit `subject: { x, y }` wins, then the area-weighted centre of `faces` (boxes as fractions, from any detector you already run), then the [focus-aware crop](#focus-aware-cropping) of its pixels or `focus` map. Frames that say nothing hold the last target, and a shot that opens blank starts on its first subject.

The camera is a small virtual operator. It holds still while the target stays inside a dead zone around the crop's centre (`deadZone`, 0.1 of the crop), follows through a One-Euro filter when the target leaves it (`minCutoff` 0.6 Hz, `beta` 12, see [landmark smoothing](#landmark-smoothing)), and never moves faster than `maxSpeed` (1.5 crop widths a second). A still subject therefore gives a perfectly still crop, even when detection wobbles by a few per cent.

Hard cuts are found by comparing each thumbnail with the one before it ([`compareOutputs`](./host-integration.md#compare-two-results-with-a-beforeafter-slider)): a cut needs at least `cutChange` (0.25) of the pixels changed, the overall structure below `cutSimilarity` (0.5), and that structure at least `cutContrast` (0.3) below the median of the two pairs either side. Fast motion lowers every pair around it, while a cut is a sudden outlier, so a camera pan or a fast drone shot is not a cut. On real footage sampled five times a second, a fast drone shot's pairs fell to 0.43 while a true cut fell to −0.15. Mark a frame `cut: true` or `cut: false` to override. At a cut the filter resets and the crop jumps to the new shot's subject on that frame, and `reframeWindowAt` never slides across it. `mode: 'hold'` keeps one crop per shot at the shot's median subject, for talking heads.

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

`@optimai/creative-agents/loop` finds the stretch of a clip that repeats without a visible jump. `findLoop(frames, { minSeconds, maxSeconds })` scores every in/out pair that fits the window on tiny luma thumbnails: the *seam* (SSIM-lite between the frame playback would show next and the loop's first frame) and *motion continuity* (the same score for the neighbours on both sides, so a pendulum at the same spot swinging the other way does not pass). Among near-equal pairs the shortest wins, so a periodic clip gives its true period, not a multiple. A seam scoring below `cleanSeam` (0.9) gets a crossfade that grows with the shortfall (0.15–0.6 s, never more than a third of the loop); `crossfade: 'always' | 'never'` forces it.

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

With a crossfade of `c` seconds the loop plays the source from `start + c` to `end` and blends its last `c` seconds into `start … start + c`, so the last output frame already shows the first: one loop lasts `duration = period − c`. The renderer seeks per frame (twice on a blended frame), so WebCodecs exports are frame-exact; the real-time recorder paces by the wall clock, so a slow seek can stretch a frame there. Loops are silent by design. `loopRecipeSettings(values)` maps the Perfect Loop template's `length` (short 0.8–3 s, medium 2–6 s, long 4–10 s) and `seam` choices. Searches take at most 900 samples and clips up to 60 seconds; 600 samples score in about 0.2 s in Node.

### Pixel color grade

Image Finish used to rely on the browser's canvas `filter`, which some browser versions lack, and there the presets silently did nothing. It now grades every pixel itself, in OKLab, so a finish looks the same in every browser and the same image, preset, intensity and seed always give identical bytes.

Each pixel goes from sRGB to linear light (exposure), then to OKLab, where the look is applied:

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

The five presets (`original`, `noir`, `warm`, `cool`, `punchy`) are combinations of these settings; `intensity` scales every setting from the identity, so 0 is always the untouched image. Large images are graded in bands of rows and stay cancellable. `output.colorEngine` reports `pixel`. Pass `colorEngine: 'css'` for the previous filter look; it is also the fallback when a context cannot read its own pixels. Saved recipes need no new field.

The engine is a public module that runs on any RGBA buffer in Node and the browser:

```js
import { GRADE_PRESETS, gradeColor, gradePixels, resolveGrade } from '@optimai/creative-agents/color-grade';

const pixels = ctx.getImageData(0, 0, width, height);
gradePixels(pixels.data, width, height, resolveGrade('warm', 0.6));                  // in place
gradePixels(pixels.data, width, height, resolveGrade({ fade: 0.08, grain: 0.3, shadowHue: 200, shadowTint: 0.03 }), { seed: 42 });
ctx.putImageData(pixels, 0, 0);
const swatch = gradeColor('#d8b48c', 'cool');                                         // preset chips and previews
```

`gradePixels(rgba, width, height, grade, { seed, rows })` grades in place and keeps alpha; `rows: [start, end)` grades one band with the same result as a single pass. `resolveGrade(presetOrSettings, amount)` validates and freezes a grade. Live camera effects still use the canvas filter.

### LUTs and film looks

After the grade, Image Finish can apply a 3D lookup table: one of three original film looks (`film`: `golden`, `teal-amber` or `matte`) or a creator's own `.cube` file (`lut`: the file's text, which wins over `film`). `intensity` scales the LUT together with the grade, the look is applied in the same cancellable bands, and `output.lut` names what was applied. A look needs the pixel engine: with `colorEngine: 'css'`, or where a context cannot read its pixels, the run fails with a clear message instead of silently dropping the look. Both settings are engine-only, so saved recipes need no new field.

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

`@optimai/creative-agents/gpu-pixels` runs the same grade and LUT as one WebGPU compute pass, behind the same arguments. Where WebGPU is missing, refused or lost, the processor quietly runs the CPU functions instead and says so, so a host never needs two code paths.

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

`run` grades and then applies the LUT, the order Image Finish uses. Pixels change in place, alpha is never touched, and runs are queued in call order. The shader reads the CPU's own sRGB decode and encode tables and hashes grain from the same integers, so a WebGPU result matches the CPU result to within one level per channel. In headless Chrome on an Apple GPU, about 0.005% of channels differed, by exactly one level. A 12-megapixel grade plus LUT took about 35 ms there, against about 1.5 s on the CPU. Arguments are checked exactly as on the CPU, with the same messages, and bad ones reject the promise. A pass the GPU refuses is redone on the CPU from the untouched pixels. Pass `fallback: false` to get the error instead. The CPU functions stay the reference: use them when you need identical bytes on every device.

`runLocalTool('image-filter', files, values, signal, { pixels })` hands Image Finish's grade and LUT to such a processor in one call, and reports `output.pixelBackend`.

### Print looks on the graphics card

The same processor runs Print Shop's looks: `print(rgba, width, height, options)` is `printPixels` in place, with the same settings and the same checks.

```js
const pixels = await createGpuPixelProcessor();
await pixels.print(frame.data, width, height, { look: 'riso duotone', inks: 'orange + teal', seed: 9 });
pixels.printBackend({ look: 'error diffusion' });           // 'cpu': Floyd–Steinberg is serial and stays on the CPU
await runCanvasLab('print', files, values, { signal, pixels }); // Print Shop on the GPU; output.pixelBackend says where
```

A histogram pass comes back first (1 KB), so the tone stretch and the dot-gain darkness use the CPU's own tables. Cell and pixel passes then work in integer maths, and halftone builds an integer summed-area table on the card. **Bayer and blue noise match the CPU byte for byte, and so does riso for real ink pairs.** Riso's ink split is float32 on the card, so two inks that are almost the same colour can flip a rare cell. Halftone dot edges are float32 too, and stay within one level. In headless Chrome on an Apple GPU, a 12-megapixel print took 30–50 ms per look with upload and read-back included, against 0.6–1 s on the CPU. Floyd–Steinberg carries its error from cell to cell, so `print()` runs it on the CPU. A failed pass is redone on the CPU too, unless `fallback` is `false`. `planPrintGrain`, `printToneLevels` and `printDarkTable` from `print` are the shared steps both paths use.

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
- **Matching the CPU.** Results match `run` and `print`. In headless Chrome on an Apple GPU, canvas and `VideoFrame` sources matched the CPU chain within one level, and Bayer, blue noise, riso and every scaled frame matched byte for byte. At 1280×720, a frame took about 1 ms for grade and LUT and 2–4 ms for riso or halftone, finished on the card. The CPU path took 45–115 ms.
- **CPU fallback.** Without WebGPU, `frame` draws the source into the canvas's 2D context and runs the CPU functions. If the graphics card fails after a canvas already has a WebGPU context, that canvas cannot switch to 2D. `frame` then rejects with `code: 'canvas-taken'`: pass a new canvas, and later frames run on the CPU.

### Readable titles and image palettes

A title color that reads on a dark photo can vanish on a bright one. Poster Lab, Letter Pose and Title Frame sample the composition behind the title block (a thumbnail of at most 64 pixels), find its dominant colors, and check the ink against every color that covers at least 5% of that area. The `ink` setting chooses what happens:

| `ink` | Behaviour |
| --- | --- |
| `readable` (default) | Keep `color` when it reaches 3:1 WCAG contrast (AA for large text) over each of those colors. When a small lightness move is enough, move only its OKLCH lightness, by the smallest step that passes, so the hue the creator chose survives. When it would take a big move (white turning grey over a bright sky), keep the color and draw the lightest scrim that passes behind the title instead; see [calm title placement](#calm-title-placement). `scrim: 'off'` always moves the lightness. |
| `image` | Start from the photo's accent (its most vivid color that is also present), then apply the same check. Falls back to `color`. |
| `exact` | Draw `color` unchanged, as before. |

The result reports the ink actually drawn as `output.ink`, so a host can say so ("Ink adjusted to #5c8300 to stay readable"). Title Frame also draws its outline on the far side of the background: a light halo behind a title darker than the image. Environments that cannot read canvas pixels draw `color` unchanged. Saved recipes need no new field.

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

### Balanced titles

Poster Lab, Letter Pose and Title Frame set their titles with a line breaker instead of first-fit wrapping. At the largest size that fits, the title keeps the fewest lines it needs, and the words are spread across those lines so they are as even as possible: no long first line over a lone last word. Hard line breaks in the title are kept. A title shrinks before any word is split between characters, and Poster Lab and Letter Pose shrink a long title rather than dropping its last lines. Type is optically sized: tracking tightens from +0.01em at 16px to −0.02em at 128px and leading from 1.25 to 1.08, so large titles sit tight and small ones stay open. `output.lines` reports the lines as drawn. Saved recipes need no new field.

The typesetter is a public module that works with any measure function, in Node or the browser:

```js
import { breakLines, canvasMeasure, fitTitle, opticalSize } from '@optimai/creative-agents/typeset';

const measure = canvasMeasure(context, size => `800 ${size}px Inter, system-ui`);
const title = fitTitle('Make something remarkable for the people you love', { measure, width: 900, height: 500, maxSize: 160, maxLines: 4 });
context.font = `800 ${title.fontSize}px Inter, system-ui`;
context.letterSpacing = `${title.tracking}px`;
title.lines.forEach((line, index) => context.fillText(line, 60, 80 + index * title.lineHeight));
```

`breakLines(text, { measure, width, fontSize, wrap, tracking })` breaks at one size. `wrap` is `balance` (default: the minimum number of lines, every line as even as possible), `pretty` (paragraph style: even lines and a free last line, but never a lone short word) or `greedy` (first fit). It is a small dynamic program over whole words, the idea behind Knuth–Plass line breaking without hyphenation. `fitTitle` searches sizes from `maxSize` down to `minSize`, measures each word and character once, and reports `fits: false` when nothing fits and `split: true` when a word had to be broken. `opticalSize(fontSize)` returns the tracking (em) and leading it uses; pass `tracking` or `leading` to override them.

### Calm title placement

Poster Lab and Letter Pose place their titles with `position: 'auto'` by default: the title block goes to the calmest part of the composed image instead of over the subject. The smart-crop focus map of the composition (the same 96-pixel analysis used for cropping) is turned into a summed-area table, and the block is scored at a grid of spots inside the frame, below the credit line. Each spot's score is the interest under the block plus a little breathing room, relative to the image's average, plus a gentle cost for leaving the layout's usual spot (bottom for Poster Lab, centre for Letter Pose). The title moves only when the new spot is clearly calmer (by a quarter of the image's average interest), so a flat, evenly busy or ambiguous image keeps the classic layout. Left-aligned compositions can also move sideways. The Poster Lab shade follows a title that moved to the top; otherwise it darkens the bottom as before. A blank artboard, an image whose pixels cannot be read, and the fixed `top`, `center` and `bottom` positions never search.

Title Frame keeps its `position` field (`bottom` by default) and also accepts `position: 'auto'`.

A scrim is drawn only when the chosen ink still fails 3:1 contrast where the title landed and a small lightness move would not fix it: a soft rounded panel, black behind light ink and white behind dark ink, at the lowest opacity (in 1% steps, from 15% so it is never invisibly faint, up to 60%) that passes over every color behind the title. If even that falls short, the ink also moves over what the scrim leaves. `output.placement` (`{ position, x, y, moved }`) and `output.scrim` (`{ color, opacity }` or null) report what was drawn; `scrim: 'off'` and `ink: 'exact'` keep the earlier behaviour. Saved recipes need no new field.

The placement steps are a public module that runs in Node and the browser:

```js
import { analyzeImageFocus } from '@optimai/creative-agents/smart-crop';
import { chooseTitleInk, placeTextBlock } from '@optimai/creative-agents/text-placement';

const focus = analyzeImageFocus(canvas, canvas.width, canvas.height);
const place = placeTextBlock(focus, { canvas, block: { width: title.width, height: title.height }, bounds: { x: 60, y: 120, width: 960, height: 1200 }, home: { x: 0, y: 1 } });
const { ink, scrim } = chooseTitleInk(backgroundsUnder(place), { prefer: ['#ffffff'], minContrast: 3 });
```

`placeTextBlock` also takes `homeBias` (default 0.25, in units of average interest), `minGain` (default 0.25), `columns`, `rows` (at most 33 each) and `breathing` (pixels, default 4% of the shorter side), and returns `interest` and `homeInterest` so you can explain a move. `regionInterest(focus, rect, canvas)` scores any rectangle, and `fitScrim(backgrounds, ink, { minContrast, minOpacity, maxOpacity, color })` returns the lightest scrim on its own, with the backgrounds as seen through it.

### Still transitions

Transition Lab draws one frame of a move between two shots at `mix` (0–100, the time through the move) and a strip of the whole move. `transition` picks the move: `wipe` (a feathered edge travelling in `direction`: `right`, `left`, `down` or `up`), `radial` (an iris opening from the centre), `luma` (the brightest parts of the first shot give way first, like light burning through), `push` (both shots slide together in `direction`) or `dissolve`. The recipe's technique names are aliases: *match cut* draws `radial`, *camera move* `push`, *light wipe* `wipe` and *morph* `luma`. `pace` sets the feathered edge (`quick` 4%, `gentle` 15%, `slow cinematic` 35% of the move) and time is eased in and out, so the default middle frame is the true midpoint and evenly spaced frames read as motion. Frame 0 is exactly the first shot and frame 100 exactly the second.

`frames` (default 5; 0, or 2–12) sets the strip: one PNG of evenly spaced frames, each at most 320 pixels wide. The result adds `output.transition` (`{ style, direction, pace, progress }`, with `requested` when a canvas that cannot read its pixels fell back to a dissolve) and `output.strip` (`{ blob, width, height, frames }`, where `frames` lists each frame's time in percent, or null). A dissolve needs no pixel reads. Reference Blend keeps its plain `mix` crossfade, and saved recipes need no new field. The run itself is a still preview; for a video of the whole move, `createTransitionClip` draws each frame for [video export](./host-integration.md#export-video-with-webcodecs-or-the-recorder).

The compositor is a public module that works on any RGBA buffers in Node and the browser:

```js
import { composeTransition, resolveTransition, transitionProgress, transitionTimes } from '@optimai/creative-agents/transition';

const plan = resolveTransition({ style: 'wipe', direction: 'left', pace: 'gentle' });
const frame = composeTransition(first.data, second.data, width, height, transitionProgress(0.4, plan.ease), plan);
const times = transitionTimes(8);                                                    // 0, 1/7 … 1 for a contact sheet
```

`resolveTransition` also takes `ease` (`linear`, `in-out` or `out`), `softness` (0 for a hard edge, up to 1) and `center` (`[x, y]` fractions, to open an iris on a subject). Every style but `push` can write into one of its inputs; the output is opaque.

### Seeded glitch

Glitch Cut draws a still-image glitch from a seed, so a shared recipe brings back the exact same picture. `effect` picks the look: `blocks` (shifted row bands and shuffled blocks), `trails` (a wide RGB split smeared into colour trails) or `echoes` (faint offset copies and deeper scanlines). The recipe's treatment names are aliases: *block displacement* draws `blocks`, *colour trails* `trails` and *frame echoes* `echoes`. `amount` (0–100, default 35) scales every part of it, and 0 is the untouched image. `seed` (a whole number from 0 to 999999, default 1) is a recipe field: the same image, effect, amount and seed give identical bytes on every engine, and another seed gives another arrangement. It is a still effect and never flashes.

The result adds `output.glitch` (`{ effect, seed, amount, engine }`). `engine` is `pixels` for the full glitch, or `bands` where a canvas cannot read its pixels: then only the seeded band shifts and a soft tint are drawn, still reproducible from the seed.

The glitch is a public module that works on any RGBA buffer in Node and the browser:

```js
import { glitchPixels, planGlitch, randomGlitchSeed } from '@optimai/creative-agents/glitch';

const seed = randomGlitchSeed();                                        // keep it to reproduce this look
const plan = planGlitch(width, height, { effect: 'trails', amount: 60, seed });
glitchPixels(image.data, width, height, plan, image.data);              // in place
```

`planGlitch` returns the layout (row `bands` with their `shift`, `blocks` with their move, the RGB `split`, `scanlines` and `echoes`) so a host can explain or animate it. `mulberry32(seed)` is the generator underneath, and `resolveGlitch` validates settings on their own. The plan uses only the generator and basic arithmetic, never `Math.sin` or other functions whose last bit can differ between engines.

### Print looks

Print Shop prints one still image on paper (`paper`, default a warm `#f4efe6`). `look` picks the process:

| `look` | Recipe name | What it draws |
| --- | --- | --- |
| `riso` | *riso duotone* | The image separated into two inks (`inks`: *pink + blue*, *orange + teal*, *yellow + purple* or *red + black*), each laid down as blue-noise grain and multiplied on the paper, with the first ink a few pixels off register (`register`) |
| `halftone` | *halftone dots* | Dots on a turned screen (`angle`, default 45°), sized by each cell's mean tone: `round` dots, past 50% round holes; `ellipse` dots that chain along the screen in the midtones; or `line`s that widen with the tone (`dot`) |
| `floyd-steinberg` | *error diffusion* | Floyd–Steinberg error diffusion, serpentine so the error never streaks one way |
| `bayer` | *ordered dither* | An 8 × 8 Bayer threshold: the crisp crosshatch of early screens |
| `blue-noise` | *blue-noise grain* | A 64 × 64 void-and-cluster threshold tile: even grain without a visible pattern |

The one-color looks print in `color` (default `#1f2433`). `scale` (1–12, default 3) is the dither cell in pixels; halftone cells are four times larger. `amount` (0–100, default 100) mixes the print over the original, and 0 is the untouched image. `seed` (0–999999, default 1) moves and turns the blue-noise tile and sets the riso misregistration: the same image and settings give identical bytes on every engine. Tones are stretched between their 0.5th and 99.5th percentiles first, so flat photos still print with a full range, and midtones are then lightened as prepress does for dot gain (`dotGain`, 0–1, default 0.45: coverage becomes x·(1 − g) + x²·g; 0 prints tones linearly), so a moody photo still shows its faces. A print needs pixel reads: on a canvas that cannot read them, Print Shop fails with a clear message rather than exporting the unprinted image. The result adds `output.print` (`{ look, scale, amount, seed, inks | ink, paper }`, plus `angle` and `dot` for a halftone that is not round at 45°, and `misregister` for a riso with a chosen register).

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

`bayerMatrix(size)` and `blueNoiseMatrix(size)` return the threshold ranks for your own shaders, and `resolvePrint` validates settings on their own. Every look uses integer math, basic arithmetic and `Math.sqrt` only; the blue-noise tile is built once from integer weights, so it does not depend on the last bit of `Math.exp`, and `printScreen(angle)` gives a turned screen's cosine and sine from a fixed Taylor series rather than `Math.cos`. The graphics card (`gpu-pixels` `print()`) takes the same `angle`, `dot`, `paper` and `misregister`; the classic 45° round screen keeps its exact shader path.

### Color palettes

Palette Pull reads the colors one photo is made of and draws them as a swatch card on the palette's own background: the photo above (or beside, at 16:9) and one swatch per color, labelled with its name, hex, `oklch()` value and share of the image. `count` (2–12 for the engine, 3–12 in recipes, default 6) is how many colors to find, and `sort` orders them: `weight` (*by presence*, most present first), `lightness` (*by lightness*, light to dark) or `hue` (*by hue*, around the wheel with neutrals last). Colors come from a thumbnail of the whole photo (longest edge 192 px), not the crop the card shows, through the same deterministic OKLab k-means as `dominantColors`, so the same photo always gives the same palette and never a color it lacks. A palette needs pixel reads: on a canvas that cannot read them, Palette Pull fails with a clear message rather than inventing colors. The result adds `output.palette` (`{ name, sort, colors: [{ name, hex, oklch, css, weight }], roles: { background, text, accent } }`), named after the selected file.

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

The ZIP writer is its own dependency-free subpath, `@optimai/creative-agents/zip`: `createStoreZip(entries)` returns a Blob and `storeZipBytes(entries)` a Uint8Array for servers and build scripts. Entries are stored, not compressed (pictures are compressed already), names are UTF-8 and must be relative paths without `..`, empty or duplicate parts, and every entry carries one fixed time (1980-01-01 unless `date` is given), so the same entries always give the same bytes. There is no ZIP64: at most 10,000 entries and 2 GiB. `crc32(bytes, previous)` is exported too.

### Tier-0 verification

Before paying a model to judge a draft, an agent can reject the obviously broken ones locally. `@optimai/creative-agents/verify` provides deterministic checks with no model, network or dependency. They run in Node and the browser in milliseconds:

| Check | Passes when |
| --- | --- |
| `checkTextContrast` | The 5th-percentile WCAG contrast of known-color text over the pixels behind it reaches `minRatio` (4.5 by default; 3 for large text). A low percentile, not the mean, so a busy background cannot hide. |
| `checkTextSize` | Rendered text is at least `minPx` tall. |
| `checkTextOverlap` | Text boxes cover at most `maxShare` of the image's visual interest, measured on the focus map above. |
| `checkSafeZone`, `checkAspect`, `checkDuration`, `checkCount` | Boxes stay inside the safe zone; the delivered size, duration and detector count are within bounds. |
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

The normalizer merges source defaults, maps legacy poster `format` to `ratio`, letter `text` to `title`, `style` to `treatment`, glitch `intensity` to `amount`, glitch treatment names to `effect`, print style names to `look` and palette order names to `sort`. Explicit canonical values win. It validates recipe values and the final engine settings. Do not merge defaults into supplied values before calling it: that would conceal whether a canonical setting was explicitly selected. Raw `runCanvasLab` remains available for applications using direct bounded engine settings.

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

Data Saver and 2G connections use manual setup. Large models also use manual setup on 3G or when reported device memory is below 4 GB. A required but unavailable WebGPU environment is unsupported. Automatic mode prepares only the selected reviewed model; it does not download every catalog model. The host still performs capability checks beyond this coarse policy. Cancel preparation when a workspace closes, preserve its user's input and offer a deliberate retry; cancel is not permission to restart a download automatically.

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

The state object is frozen and replaced on every change, so `subscribe`/`getState` work directly with React's `useSyncExternalStore`. Progress accepts `{ stage | phase, loaded, total, progress, message }`: a fraction is converted to bytes with the declared `bytes`, a reported `total` replaces it, and bytes never move backwards within one run. A `verify` stage becomes `verifying`. A second `start()` joins the running one, a user's `start()` or `abort()` during `check()` wins over the late check result, and a check that finds a load already running polls it (`pollMs`, default 800) instead of starting a duplicate download; `abort()` then calls your `cancel`. `reset({ state, message })` resyncs after the model was released elsewhere. With a `check`, the controller starts in `checking` so no Download button flashes before the first check; `policy` may be a function so browser hints are read at check time rather than during server rendering; `dispose()` on unmount stops only this controller's own download and polling, never a load it merely observed. `formatBytes` uses decimal units as operating systems show downloads (`453 MB`, `3.8 MB`, `1.7 GB`), and `describeModelProgress({ loaded, total })` gives `"120 MB of 453 MB"`.

`downloadVisionModel`, `loadVisionModelBuffer` and browser writer `load()` remain explicit function calls internally. Recipes contain neither download policy nor model/worker URLs. Inference stays separate from setup: preparing a model does not generate a new take, request a camera or trigger paid production.

## Browser writing

Install the reviewed optional dependency in your isolated browser host:

```sh
npm install --save-exact @mlc-ai/web-llm@0.2.85
```

Create a local worker entry that imports `WebWorkerMLCEngineHandler` from the installed WebLLM dependency and calls the kit's `attachBrowserWritingWorker(WebWorkerMLCEngineHandler)`. Bundle that entry locally; a recipe cannot supply its own worker URL. The runtime downloads only the configured public Qwen 3.5 0.8B model and matching compiled WebGPU library when the host calls `load()`, either automatically after agent selection under the setup policy or through a manual Download control. The first download is approximately **453.2 MB**; HTTPS or localhost, Web Workers, WebGPU with `shader-f16` and sufficient GPU memory are required. The configured context is 4096 tokens, and the official model estimate is approximately 1.63 GB of GPU memory. Device support checks are conservative and cannot guarantee successful allocation on every GPU.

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

The five writing contracts are Cast Notes, Style Brief, Storyboard Builder, Prompt Branches and Story Seed. Briefs are limited to 2,000 characters in the browser, with a 2,048-token output budget. New storyboards start with three scenes for a quick draft. Longer storyboards can take several minutes on a compact model. Storyboards longer than three scenes are written scene by scene with preceding actions as continuity context, then the combined artifact is validated. A malformed or incomplete draft receives one bounded repair; failure is reported without substituting a canned document. `cancel()` terminates the active worker, and `unload()` releases the session. Model files are fetched and cached, while creative prompts and generated text remain in the browser. There is no server or Ollama fallback in this browser engine.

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

`language` is the language of the brief and the writing as a BCP 47 tag; only its base is used (`ja` of `ja-JP`) and the default is `en`. Built-in models accept a short list of output languages that grows with browser releases, so the runtime asks the browser instead of keeping a list. Every draft runs in a fresh session whose system prompt is the task, with the writing schema as the Prompt API's `responseConstraint`, and the session is destroyed afterwards, so no earlier draft stays in the model's small context. Briefs are limited to 2,000 characters, and storyboards longer than three scenes are written scene by scene, as in the WebLLM runtime. `model` in the result is `browser-built-in`: the browser chooses the actual model and a host or recipe cannot. The SDK has not measured writing quality across browsers; treat it as a fast first backend and keep another one available.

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

1. **Colour guided filter** (He, Sun & Tang). On a working grid of at most `maxSide` (512) pixels on the long side, every window fits alpha as a linear function of the photo's RGB, so the edge moves to where the colour changes. The averaged coefficients are then applied to the full-size photo (the "fast guided filter"), so the edge has full-resolution detail although the maths ran on the small grid. Box means use running sums, so the cost does not grow with `radius`.
2. **Edge band.** The filter keeps the coarse mask's average, so a smeared ramp survives inside the edge. A smoothstep over `0.5 ± band` (0.3) makes it crisp again; `band: 0.5` keeps the filter's own ramp.
3. **Foreground colour** (`apply` only, blur-fusion after Forte & Pitié). For partly transparent pixels, local foreground and background colour means weighted by alpha give `F = F̄ + α(I − αF̄ − (1 − α)B̄)`, which removes the old background's tint from hair and edges. `foreground: false` writes alpha only.

| Option | Default | Range | Effect |
| --- | --- | --- | --- |
| `radius` | 0 (automatic, about 1/80 of the working long side) | 1–32 | Window size on the working grid; larger reaches further from a misplaced mask edge |
| `epsilon` | 0.001 | 0.000001–0.1 | How much colour change counts as an edge; smaller follows finer detail and more noise |
| `band` | 0.3 | 0.05–0.5 | Soft zone around alpha 0.5 after filtering |
| `maxSide` | 512 | 64–1024 | Working grid size; the result is always full size |
| `foreground` | true | boolean | Clean edge colours in `apply` |

On a synthetic portrait (a 1/6-resolution mask, 14 hair strands, a textured subject on an uneven background) the mean alpha error in a band around the head edge falls from 0.12 for the upscaled mask to under 0.03, and the old background's tint on edge pixels falls from about 64 to 9 levels of 255. A 1600 × 1200 photo takes about 0.3 s on a laptop CPU in Node. It is still a filter, not a matting model: it sharpens and cleans hair the mask partly covers, but strands the segmenter dropped entirely do not come back, and hair against a background of the same colour and see-through fabric stay hard.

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

The renderer caps pixel density, renders manual previews only on change, and suspends turntable motion when hidden, offscreen or reduced motion is requested. Exports render the current camera immediately before PNG readback. The scene recipe contains settings and camera state; imported GLB geometry is not included. Keep the original model with it. `dispose()` releases geometry, material, textures, decoded bitmaps, environment/shadow targets, renderer and listeners. These ownership choices follow the [Three glTF loader's bitmap guidance](https://threejs.org/docs/pages/GLTFLoader.html); interaction uses [OrbitControls](https://threejs.org/docs/pages/OrbitControls.html).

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

`renderSplats` is a CPU preview for thumbnails, cards, poster frames and Node: it projects each splat's 3D covariance to a screen ellipse, sorts by depth in one 16-bit bucket pass and composites front to back, stopping per pixel once it is opaque. It returns how many splats it drew and skipped (behind the camera or invisible). It draws the base colour only; view-dependent colour (`harmonics` says how many coefficients a file carried) is dropped, and `.splat` files never carry it. For live orbiting at full resolution, hand the same file to a WebGL splat viewer.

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

`importSplat` validates and budgets the bytes with `prepareSplatPreview` first (pass a preview you already made to skip the second read), so Spark only ever parses the compact `.splat` this package wrote: never the raw file, never a URL. The subject is turned upright (`up` defaults to `-y` for trainer captures and `y` for point clouds), scaled to the stage and stood on the floor from the floater-trimmed bounds. A `SparkRenderer` joins the scene once and its sort updates are folded into a single redraw, so the on-demand stage stays idle when nothing moves. Splats keep the light they were captured in, so lighting presets and material overrides do not apply. A newer import, a demo or `dispose()` cancels a pending import and frees its mesh, and a Spark failure leaves the previous subject in place. When the peer is missing, `importSplat` throws an install message. Catch it and keep the `drawSplatPreview` still as the fallback. A host that bundles Spark can pass it once as `Spark` in the runtime given to `createScene3DStageWithRuntime`. `configuration()` records the splat's `count`, `shown`, `format` and `up`; the splat data itself stays with the creator.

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

The public camera engines render canvases, not a finished recording container. A host can capture snapshots or use a browser-supported `MediaRecorder` on the canvas stream, enforce its recording duration/size limits and offer an explicit download. Studio's host limits recording to 30 seconds/32 MiB. It requests no microphone track for this feature. These effects are not identity face swaps, emotion detection or a guarantee of frame-rate on every device. Stop all camera tracks when the workspace closes or becomes hidden, including late permission responses; `createCameraLease` handles that late-response ownership.

### Landmark smoothing

Raw face and pose landmarks jitter by a pixel or two at rest, and a fixed low-pass that hides the jitter also lags behind a fast turn. `landmark-filter` implements the [One-Euro filter](https://gery.casiez.net/1euro/) (Casiez, Roussel and Vogel, CHI 2012): its cutoff rises with the signal's speed, so values hold still at rest and follow quick moves. It runs anywhere, including Node, and has no dependencies.

```js
import { createOneEuroFilter, createOneEuroVectorFilter } from '@optimai/creative-agents/landmark-filter';

const x = createOneEuroFilter({ minCutoff: 1, beta: .5 });
x.filter(rawX, performance.now()); // timestamps in ms; cutoffs in Hz

// 33 pose landmarks × (x, y, z): each landmark adapts to its own 3D speed.
const pose = createOneEuroVectorFilter(33 * 3, { minCutoff: .8, beta: 2, stride: 3 });
const smoothed = pose.filter(flatLandmarks, performance.now());
```

`minCutoff` sets stillness at rest (lower is steadier), `beta` sets how quickly the cutoff opens with speed (higher lags less) and `dCutoff` smooths the speed estimate. With `stride`, components are grouped into points that adapt to their Euclidean speed, so a diagonal move is filtered like a straight one and a moving hand does not unlock a still shoulder. The first sample passes through unchanged. A repeated or earlier timestamp, or a non-finite value, holds the previous output. `reset()` starts over, for example after the subject changes.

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

The result contains a title, summary, sections with headings and body text, a reviewed Studio prompt, model name, provider and template ID. It is a written creative artifact rather than an image, animation or completed Studio project. Treat model output as plain untrusted text; do not evaluate it or render it as raw HTML. Run only one local model job at a time and let users stop it. Model size and hardware determine inference speed; the SDK does not promise a universal completion time.

Eligible installed models must support local completion and have a reported size of at most 8 GiB. Cloud and embedding-only models are excluded. The runtime checks eligibility before sending a generation request.

Storyboard Builder generates a purpose, action, visual treatment, framing, dialogue and sound direction for every scene. Prompt Branches generates a shared premise, complete prompt and explanation of the difference for every alternative. The model writes these as separate structured fields; the SDK validates them and formats their public body text as labeled lines. Explicit art direction must remain in every scene or prompt, and branches retain a supported paired-cast premise. Scene and direction numbers are supplied by the SDK. These structural checks help preserve the brief; users should still review the creative result before production.

### Constrained writing output

Every writing runtime decodes against the writing contract's JSON Schema, so a model can only emit what the schema admits: Ollama 0.5 and later receive it as `format` (llama.cpp grammar), WebLLM as `response_format.schema` (XGrammar) and the browser's built-in model as `responseConstraint`. Ollama older than 0.5 falls back to JSON mode, with the schema kept in the prompt, and the result says which happened in `decoding` (`'schema'` or `'json'`).

`prepareCreativeAgentTask` returns two schemas. `task.schema` is the prompt-facing form (a plain `items` list, unchanged in shape). `task.decodingSchema` is what the decoder gets: Cast Notes, Style Brief and Story Seed have one `prefixItems` slot per fixed heading, so headings cannot be reordered, repeated or skipped. Every text maximum in both is fitted to the artifact budget, so the longest draft the schema admits still fits it (`task.fitsBudget`; 5% is kept for JSON escapes). A 12-scene storyboard now admits about 10,800 characters instead of about 20,000, with action lines of up to 165 characters instead of 350; short contracts keep their full lengths. Content checks the decoder cannot express, such as repeated sentences, the requested art direction and named subjects, still run in the validator, with the one repair.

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
const video = await exportCanvasVideo({ plan, canvas: clip.canvas, frames: 120, fps: 30, render: frame => clip.draw(frame, 120) });
clip.close();
```

Depth maps are `{ width, height, data: Float32Array }` with 0 = far and 1 = near. They are relative (the model predicts disparity), not distances. `normalizeDepth` stretches any map to that range and `depthToPixels` draws it in grey.

**The model is pinned and verified.** `DEPTH_MODEL` names one commit of `onnx-community/depth-anything-v2-small` with the byte size and SHA-256 of every weight file and the Git blob id of both config files. With `{ ort }`, the SDK downloads the weights itself through `createVerifiedModelCache`, checks them and hands the bytes to `ort.InferenceSession.create`; if WebGPU fails to start (for example a browser that has `navigator.gpu` but no adapter) it falls back once to WebAssembly with the q8 weights, unless you asked for `device: 'webgpu'`. Set `ort.env.wasm.wasmPaths` to where you serve ONNX Runtime's WASM files; bundlers cannot follow its dynamic WASM imports. With `{ transformers }`, `createDepthEstimator` installs `createVerifiedModelCache` as transformers.js's custom cache, so the SDK fetches the pinned files itself (no credentials, byte-capped), checks them before transformers.js sees a byte, and keeps verified copies in Cache Storage by hash. Weights from any other revision, or ONNX files that are not on the list, throw `unverified-model` instead of downloading. Other URLs go to the cache the host had set, so a host's other transformers.js models are unaffected. The estimator also turns off transformers.js's local-model lookup and its own browser cache. A host that builds its own pipeline can pass it as `{ pipeline }` instead; its results report `source: 'host'`.

**Licenses and peers.** Depth Anything V2 Small is Apache-2.0. The Base, Large and Giant sizes are CC-BY-NC-4.0 (non-commercial) and are deliberately not offered. Prefer `npm install --save-exact onnxruntime-web@1.31.1` (MIT, no install script, no native packages; the browser needs one 29.5 MB WASM file). `@huggingface/transformers@4.3.2` (Apache-2.0) also works, but it installs `onnxruntime-node` (about 300 MB, with an install script) and `sharp` for its Node.js side. The SDK never imports either peer.

**Measured.** In headless Chrome on a 10-core Mac with WebAssembly on one thread (no cross-origin isolation): the q8 weights downloaded and verified in 5.8 s, a stored copy was re-verified and loaded in 0.7 s, and one 1280×720 photo took 7.8 s to read (a 924×518 depth map). WebGPU was not available in that run.

**Limits.** The model sees at most 1024 px on the long side (`DEPTH_LIMITS.inputSide`) and the renderer works at the photo's own size up to 16 megapixels; in headless Chrome on a 10-core Mac a frame took about 20 ms at 640×384 and 50 ms at 1280×768 of CPU work, so preview at a smaller size and leave full size to export. A depth warp cannot see behind things: large camera moves smear the edges of uncovered areas, which is why the recipe strengths stay small.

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

**How it ranks.** Each color, tone and shape hint and each matched word scores 0–1 and the asset's score is their mean, so an asset that fits everything asked ranks first. A color counts from 1% of the picture and is full strength at 20%, so a small red car still counts. *no red* scores pictures with little or no red; *-garden* and *without garden* leave out every asset whose name, tags or caption has the word. A word that no asset has is reported in `unmatched` and does not lower anyone's score. An empty query lists every asset in the order added.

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

**How meaning and looks combine.** Pass `calibrate: siglipMatchChance` to `search`. Each picture's match chance counts relative to the best one in the index, blended with the look and name hints (`vectorWeight`: 0.7 by default, 0.4 when every word is a color, tone or shape word, because those are measured exactly from the pixels). So the best match by meaning leads even when no picture is a strong match, and a hint such as *night* (dark) only reorders pictures that mean about the same. `similarity` on each result is the raw cosine; `siglipMatchChance(similarity)` is a 0–1 chance a UI can show.

**The weights are pinned and verified** by `createVerifiedModelCache`, exactly as for depth: other revisions or unlisted ONNX files never run, and verified copies are stored by hash in Cache Storage. If a half fails to start on WebGPU it moves once to WebAssembly with q8 weights, unless you asked for that half's `device: 'webgpu'`. `assetEmbedderPlan` refuses q8 on WebGPU: in ONNX Runtime Web 1.31.1 it returned the same vector for every picture. Calls queue one at a time across both halves, so a search typed while pictures are still being read waits a moment instead of failing: ONNX Runtime Web's WebGPU backend refuses overlapping runs of different sessions ("Session mismatch"). Errors are `AssetEmbedderError` with a stable `code`.

**Measured.** In headless Chrome on a 10-core Mac, 20 illustrated scenes indexed with their names hidden and 12 plain searches. The right picture came first for 12 of 12 with the default plan (pictures on WebGPU, 108 ms each; searches on one-thread WebAssembly, about 0.3 s each) and 12 of 12 on WebAssembly only (0.9 s per picture). First downloads: 13 s for the WebGPU image encoder, 32 s for the WebAssembly one and 21 s for the text encoder on that connection; stored copies were re-verified and started in about 0.4 s. The q4f16 text encoder found the right picture first only 8 of 12 times, which is why searches use q8. The tokenizer matched SentencePiece's own output on 514 of 514 test phrases.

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

The smoke command runs all five writing agents sequentially with public example text and their default settings. The runtime validates each artifact's structure, exact section count, required headings, bounded content and absence of repeated filler. The report includes each artifact and elapsed time. It stops with an error if an agent fails validation; it does not fabricate a successful result. `--report` writes only a specifically requested new JSON file and refuses to overwrite an existing file.

```sh
OPTIMAI_OLLAMA_URL=http://127.0.0.1:11435 npm run smoke -- --model qwen3.5:2b --report /absolute/path/to/new-agent-smoke-report.json
```

`npm test` needs no Ollama installation or model. CLI and MCP integration tests start a controlled mock HTTP provider on an ephemeral literal-loopback port; they verify the real public SDK and subprocess commands without installing or invoking a model. A sandbox must permit that local listener for these integration tests.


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
