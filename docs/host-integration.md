# Integrate agents into your application

A host reads a recipe, validates it, resolves a reviewed implementation and supplies the user's selected inputs. The SDK works independently of OptimAI Studio. Start with the [browser example](../examples/browser/) for a complete canvas input → preview → export flow, then use the [runtime guide](./runtimes.md) for optional writing, vision, 3D and camera engines. The [interactive example](../examples/interactive/README.md) shows the same engines without the private Studio app.

A recipe is configuration for code you have already chosen to ship. It cannot install JavaScript, select a worker URL, add a new model service or grant itself account access.

## Use the SDK from source

Clone the [public repository](https://github.com/OptimaiNetwork/optimai-creative-agents) to use its modules directly. The snippets below assume a JavaScript module at the repository root; adjust relative imports for your application's layout. The package is not currently published to npm.

### Install the checkout as a dependency

An application can depend on a local checkout (for example a Git submodule) and import it by name, exactly as it would a published package:

```json
{ "dependencies": { "@optimai/creative-agents": "file:../optimai-creative-agents" } }
```

```js
import { AGENT_CATALOG } from '@optimai/creative-agents';
import { runCanvasLab } from '@optimai/creative-agents/canvas-lab';
```

`npm install` links the checkout, so edits show up without reinstalling. Every public subpath is listed in `package.json` `exports` (and in [`llms.txt`](../llms.txt)); files without a subpath are internal and refuse to resolve. Each subpath:

- names its `.d.mts` declaration first, so TypeScript with `moduleResolution` `bundler`, `node16` or `nodenext` types it with no `paths` mapping;
- resolves for `import` and, through a `default` condition, for CommonJS `require()` on Node versions that load ES modules synchronously (20.19+, 22.12+), so CommonJS test harnesses share the one module instance;
- keeps the optional peers optional: install `three`, `@mediapipe/tasks-vision` or `@mlc-ai/web-llm` in your application at the pinned version only if you ship the engine that needs it.

A container build that runs `npm ci` before copying sources needs the checkout's `package.json` at the linked path first. Routes that serve the SDK's own files (artwork, a starter download) should check that the folder they read names itself `@optimai/creative-agents` before serving anything from it.

## Import and export validated JSON

```js
import { validateAgentManifest, compileAgentPrompt } from './src/index.mjs';

export async function readRecipe(file) {
  if (file.size > 65_536) throw new Error('Choose a manifest no larger than 64 KiB.');
  const result = validateAgentManifest(JSON.parse(await file.text()));
  if (!result.success) throw new Error(result.errors.join('\n'));
  return result.manifest;
}

export function serializeRecipe(candidate) {
  const result = validateAgentManifest(candidate);
  if (!result.success) throw new Error(result.errors.join('\n'));
  return JSON.stringify(result.manifest, null, 2) + '\n';
}

export function prepareRecipe(candidate) {
  const result = validateAgentManifest(candidate);
  if (!result.success) throw new Error(result.errors.join('\n'));
  return compileAgentPrompt(result.manifest);
}
```

Wire `readRecipe` to an explicit file picker. Show parse and validation failures in the UI, and validate again after editing settings and before execution. Save the detached `result.manifest` rather than retaining the original mutable object. `serializeRecipe` produces portable JSON for a download or host-owned storage; persistence is a host decision. Preparing a prompt performs no inference or media processing.

The static [manifest schema](../schema/agent-manifest.schema.json) uses JSON Schema 2020-12. The SDK additionally checks plain-data structure, the chosen template's category and fields, string limits and privilege values. It rejects unknown properties, accessors, hidden keys, prototype-shaped data and excessive nesting in direct JavaScript calls. Recipe briefs allow up to 4,000 characters; individual runtimes can enforce a smaller limit.

Treat recipe metadata, compiled prompts and model output as untrusted plain text. Use text nodes or your framework's escaped text rendering. Do not evaluate them or render them as raw HTML.

## Dispatch a reviewed operation

Use the source catalog's versioned `workspace` descriptor to select an adapter your application already bundles. `getAgentWorkspace(id)` returns its `kind`, reviewed `operation` and optional presentation `headline`; `AGENT_WORKSPACE_CONTRACT_VERSION` is `1.6`; the v1 recipe schema remains unchanged. Template titles, descriptions, fields and artwork remain public presentation data. Legacy `executionKind` and `runtime` exports are retained for older consumers.

### Input policy

`getAgentInputPolicy(id)` tells a host what to ask for before it opens a workspace. It is derived from the same `workspace` descriptor, so it needs no contract bump and no recipe change:

```js
import { getAgentInputPolicy } from '@optimai/creative-agents';

const { minFiles, maxFiles, accept, maxBytes, needs, optional, onDevice } = getAgentInputPolicy('reference-blend');
// { minFiles: 2, maxFiles: 2, accept: 'image/png,image/jpeg,image/webp', maxBytes: 20971520,
//   needs: ['canvas'], optional: [], onDevice: true }
```

Use `accept` for the file input, `maxFiles > 1` for `multiple`, and `minFiles` for empty-state copy. `needs` lists browser features from `AGENT_INPUT_NEEDS` that the agent cannot run without (`webgl` for 3D and Frame Sculpture, `web-audio` for Sound Canvas, `worker`, `wasm` and `offscreen-canvas` for vision). `optional` lists features that only enhance it: a camera, face tracking or `media-recorder` export for camera agents, and `webgpu` for writing, which can also use a local Ollama runtime. `onDevice` is `false` only for guided and sketch templates, whose result comes from a host production step. The engines stay the authority: they re-check counts, types and bytes on every run, so a policy is for interface decisions, not validation.

Keep a host-owned allowlist of supported workspace versions and operations. The catalog can describe an operation, but it cannot install an adapter in a running application. A new template that reuses a supported operation can appear and open its workspace after a reviewed SDK upgrade; a new operation or custom interface needs integration and testing first.

For example, this host deliberately exposes the four original still-image processors:

```js
import { getAgentTemplate, getAgentWorkspace, validateAgentManifest } from './src/index.mjs';
import { runLocalTool } from './src/browser-runtime.mjs';

const IMAGE_OPERATIONS = new Set(['image-filter', 'image-resize', 'image-grid', 'type-overlay']);

export async function runImageRecipe(candidate, files, signal) {
  const checked = validateAgentManifest(candidate);
  if (!checked.success) throw new Error(checked.errors.join('\n'));
  const manifest = checked.manifest;
  const templateId = manifest.recipe.templateId;
  const workspace = getAgentWorkspace(templateId);
  if (workspace?.kind !== 'canvas' || !IMAGE_OPERATIONS.has(workspace.operation)) {
    throw new Error('This host does not run this recipe. Choose an installed image tool.');
  }
  const template = getAgentTemplate(templateId);
  const values = Object.fromEntries(template.fields.map(field => [field.id, field.default]));
  Object.assign(values, manifest.recipe.values);
  return runLocalTool(workspace.operation, files, values, signal);
}
```

Supply selected browser `File` objects, pass an `AbortSignal` from your Stop control and show the returned `{ blob, width, height, filename }` as a PNG preview. The engine validates actual image signatures, dimensions and resource limits. No recipe can supply a media URL or cause this processor to fetch it. Revoke object URLs your application creates when a preview is replaced or removed.

A broader host can add these reviewed runtime adapters:

| Capability | SDK entry and dispatch | Output and host requirements |
| --- | --- | --- |
| Original image processing | `browser-runtime` → `runLocalTool` | PNG; selected PNG/JPEG/WebP files and bounded settings |
| Additional composition | `canvas-lab` → `canvasLabRecipeSettings`, `runCanvasLab` | PNG and the title ink, lines, placement and scrim, transition, glitch seed, print look or palette actually drawn; normalize defaults, canonical settings and saved v1 aliases |
| Color | `color` → `pickLegibleColor`, `analyzeImageColors`, `dominantColors`, `mixColors`; `color-grade` → `gradePixels`, `resolveGrade`, `gradeColor`; `lut` → `parseCubeLut`, `applyLut`, `filmLut`, `lutColor`; `gpu-pixels` → `createGpuPixelProcessor` (grade, LUT, `print` and camera/video `frame`) | OKLab/OKLCH conversions, WCAG contrast, readable ink, deterministic image palettes, a per-pixel OKLab grade and strict `.cube` LUTs; Node and browser. `gpu-pixels` runs the grade, LUT and Print Shop's riso, halftone, Bayer and blue-noise looks on WebGPU (grade and LUT within one level, Bayer and blue noise byte for byte), draws camera and video frames from source to canvas with no read-back, and falls back to the CPU by itself |
| Transitions | `transition` → `composeTransition`, `resolveTransition`, `transitionProgress`, `transitionTimes`, `transitionClipTime`; `canvas-lab` → `createTransitionClip` | Wipe, iris, light-key, push and dissolve frames between two RGBA buffers with eased time and feathered edges; a Transition Lab video clip that holds each shot and draws any frame; Node and browser |
| Glitch | `glitch` → `glitchPixels`, `planGlitch`, `randomGlitchSeed`, `mulberry32` | Seeded block, colour-trail and echo glitches on an RGBA buffer, identical bytes for the same seed; Node and browser |
| Color palettes | `palette` → `pullPalette`, `buildPalette`, `paletteFiles`, `paletteCss`, `paletteJson`, `paletteAse`, `paletteGpl`, `readAse`, `colorName` | Named OKLCH swatches with background, text and accent roles from RGBA pixels or any swatch list; CSS custom properties, JSON, Adobe Swatch Exchange and GIMP palette files, and `.ase` import; Node and browser |
| Colour-vision check | `color-vision` → `simulateColorVision`, `simulateColor`, `colorVisionFilter`, `colorVisionMatrix`, `checkPaletteDistinct`, `checkInkVision`, `describeColorVision` | A picture as seen with red-green or blue-yellow color blindness (pixels or an SVG filter), the palette pairs that fall together and titles that stop reading; Node and browser ([guide](./runtimes.md#colour-vision-check)) |
| Print looks | `print` → `printPixels`, `resolvePrint`, `separateDuotone`, `bayerMatrix`, `blueNoiseMatrix`, `printScreen` | Riso duotone, halftone dots (any screen angle; round, ellipse or line dots) and Floyd–Steinberg, Bayer and blue-noise dithers on an RGBA buffer, on any paper colour with a chosen riso register; identical bytes for the same settings; Node and browser |
| Typography | `typeset` → `fitTitle`, `breakLines`, `opticalSize`, `canvasMeasure`; `text-placement` → `placeTextBlock`, `chooseTitleInk`, `fitScrim`, `regionInterest` | Balanced or paragraph line breaks and optical tracking and leading for titles, against any measure function; title placement in the calmest region of a focus map and the lightest scrim that keeps an ink readable; Node and browser |
| Safe zones | `safe-zone` → `safeZoneRect`, `safeZoneOverlays`, `safeZoneBounds`, `describeSafeZone` | Where social apps draw over a picture of any shape, as approximate presets, and whether a title stays clear; Node and browser ([guide](./runtimes.md#safe-zones)) |
| Browser vision | `vision-runtime` → `downloadVisionModel`, `runBrowserVision`, `openObjectSelect` | PNG and analysis, or tap-to-select masks; selected-agent setup policy, reviewed local worker and WASM assets |
| Browser writing | `browser-writing-runtime` → `createBrowserAgentRuntime` | Validated written artifact; selected-agent setup policy, supported WebGPU device and local worker |
| 3D scene | `scene-3d` → `scene3DRecipeSettings`; `scene-3d-runtime` → `createScene3DStage`, `importSplat`, `splatUp`, `loadSplatRuntime` | Procedural/local GLB WebGL stage, live Gaussian splats on the optional `@sparkjsdev/spark@2.4.0` peer, PNG and scene recipe; optional reviewed Three peer |
| Gaussian splats | `splat` → `readSplatFile`, `writeSplatFile`, `reduceSplats`, `splatBounds`, `splatOrbitCamera`, `renderSplats`, `detectSplatFormat`, `prepareSplatPreview`, `drawSplatPreview`, `SPLAT_VIEWS` | Bounded reading of trainer `.ply`, point-cloud `.ply` and `.splat` captures, a compact `.splat` writer, a budgeted reduction and a CPU preview into any RGBA pixels, and a read-once still viewer for a 2D canvas with named turntable views; Node and browser, no dependency |
| Camera effects/avatar | `camera-runtime`, `camera-renderer`, `camera-tracking`, `camera-worker`, `landmark-filter` | Canvas effects and original face-driven avatar; explicit permission and local verified tracking worker |
| Music visuals | `music-reactive` → `createMusicReactiveRenderer`, `beat-tracker`; `offline-analyser` → `createOfflineAnalyser` | Measured spectrum looks with an optional flash-limited beat pulse; the host owns the audio graph, playback and recording. The offline analyser reads a decoded song at any time with live `AnalyserNode` bytes, for frame-by-frame export; Node and browser |
| Timed lyrics | `lyrics` → `parseLyrics`, `createLyricsTrack`, `layoutCaption`, `drawLyrics`, `describeLyrics` | Strict `.lrc`/`.srt` reading and words that light on the beat, flash-limited, for `music-reactive` or any canvas; Node and browser ([guide](./MUSIC-MOTION.md#lyrics-on-the-beat-lyrics)) |
| Depth parallax | `depth` → `createDepthEstimator`, `guessDepth`, `createParallaxRenderer`, `depthCameraAt`, `createDepthMotionClip`, `createVerifiedModelCache`, `DEPTH_MODEL` | A relative depth map from pinned, verified Depth Anything V2 Small weights (optional `onnxruntime-web@1.31.1` peer, or `@huggingface/transformers@4.3.2`) or a model-free guess, and the Depth Motion camera move as frames for video export |
| Asset search | `asset-search` → `createAssetIndex`, `readImageFeatures`, `describeImage`, `parseAssetQuery`, `loadAssetIndex` | Find a creator's own images by color, shade, tone, shape and name with reasons and the words it could not use; takes any embedding model's vectors, tied to that model; storable JSON; Node and browser, no model |
| Search by meaning | `asset-embedder` → `createAssetEmbedder`, `assetEmbedderPlan`, `isAssetEmbedderCached`, `siglipMatchChance`, `SIGLIP_MODEL` | SigLIP base (Apache-2.0) image and text embeddings on the optional `onnxruntime-web@1.31.1` peer, pinned and verified, downloaded per half only when asked (168 MB with WebGPU, 213 MB without), for `createAssetIndex` |
| Video export | `video-export` → `probeVideoExport`, `exportCanvasVideo`, `encodeCanvasVideo`, `recordCanvasVideo`, `chooseRecorderType`, `readMediaForExport`, `waitMediaReady`, `rewindMedia`, `waitForExportSetup`, `videoExportFilename`, `saveBlob` | MP4 or WebM from a canvas: frame by frame through WebCodecs with the optional `mediabunny` peer, or a real-time MediaRecorder fallback with bounded input, a real rewind and cancellable setup; errors carry a stable `code` |
| Run records | `run-record` → `createRunRecord`, `digestInputs` (bounded for audio/video), `parseRunRecord`, `createRunHistory` (`toJSON`/`fromJSON`), `saveRunHistory`/`loadRunHistory` (Web Storage that never throws), `runRecipeValues`, `encodeRecipeLink`, `decodeRecipeLink`; `canvas-lab` → `canvasLabRecipeValues` | A stable hash per result over template, settings, seed, SDK version and an input digest; tamper-checked JSON; a de-duplicated run list; settings back to recipe values for Remix; remix links; Node and browser |
| Batches and ZIPs | `batch` → `runRecipeBatch`, `createBatchZip`, `batchRecipe`, `batchOperation`; `zip` → `createStoreZip`, `storeZipBytes`, `crc32`, `zipNameProblem` | One recipe over up to 100 pictures, two to four at a time, with per-picture results and run records; a store-only, deterministic ZIP with a manifest; Node and browser. See [one recipe, many pictures](./runtimes.md#one-recipe-many-pictures) |
| Settings forms | `form-schema` → `getAgentFormSchema`, `listFormFields`, `getAgentFieldRoles`, `plainFormSchema` | JSON Schema 2020-12 per template with control, step, group and role hints; one source for builders, docs, MCP and host gates; Node and browser |
| Capability probe | `capabilities` → `probeCreativeCapabilities`, `detectCreativeCapabilities`, `assessAgentCapabilities`, `modelSetupEnvironment` | What this browser and device can run (WebGPU adapter, WebGL, WebCodecs, OffscreenCanvas, `ctx.filter`, camera, memory, Save-Data) and the card words for each template, without asking for any permission; browser, testable in Node |
| Accessible motion and alt text | `accessibility` → `createMotionPreference`, `describeMotionPreference`, `reducedMotionSettings`, `getAgentMotion`, `measureFlashes`, `frameLuminance`, `createFlashLimiter`, `describeAgentOutput`, `colorName` | One reduced-motion source with an in-app override for the 3D and frame sculpture stages, each agent's reduced variant, the WCAG 2.3.1 flash limiter and a flash meter for rendered frames, and alt text for any export written from its settings; Node and browser |
| Card previews | `card-preview` → `renderAgentPreview`, `createPreviewPlayer`, `getAgentPreview` | A small deterministic looping animation per agent for gallery cards (shapes only, no text or images, nothing flashes); hover-to-play with a poster frame for reduced motion; Node, workers and the browser |
| A/B compare | `compare` → `compareOutputs`, `compareImages`, `describeComparison`, `splitView`, `stepSplit` | How two results differ (share changed, PSNR, SSIM-lite structure, OKLab colour shift, changed region, optional diff heatmap) in numbers and plain words, plus the clip and keyboard steps for a before/after slider; Node and browser |
| Vertical reframe | `reframe` → `planReframe`, `planVideoReframe`, `reframeWindowAt`, `drawReframedFrame`, `drawReframeComparison`, `createReframeRenderer`, `prepareReframeExport`, `reframeOutputSize`, `reframeRecipeSettings` | A smooth, cut-aware moving 9:16, 4:5 or 1:1 crop over sampled video thumbnails (focus map, faces or a subject point), with a dead zone, One-Euro smoothing, a speed cap and a hold-per-shot mode; Node and browser. See [vertical reframe](./runtimes.md#vertical-reframe) |
| Perfect loop | `loop` → `findLoop`, `planVideoLoop`, `loopFrameAt`, `renderLoopFrame`, `drawLoopTimeline`, `createLoopRenderer`, `loopRecipeSettings`, `describeLoop`, `loopCrossfadeFor` | The in/out pair of a clip that repeats with the least visible jump (SSIM-lite seam plus motion continuity on 48 px thumbnails), its true period on a periodic clip, a crossfade only when the seam needs one, a timeline with the seam marked and a frame-exact renderer for `exportCanvasVideo`; Node and browser. See [perfect loop](./runtimes.md#perfect-loop) |
| Progress | `progress` → `normalizeProgress`, `describeProgress`, `progressSteps`, `createProgressReporter`, `ENGINE_PROGRESS_STAGES` | One `{ stage, message, loaded, total, frame, frames, progress }` event from vision, writing, frame sampling and canvas runs, staged words for it and a stepper; Node and browser |
| Model preparation | `model-setup` → `getModelSetupPolicy`, `createModelSetupController`, `describeModelSetup`, `formatBytes` | Automatic/manual/unsupported decision, one abortable setup state machine with byte progress, and readable sizes; host supplies the reviewed load and check calls |
| Built-in browser writing | `builtin-writing-runtime` → `createBuiltinAgentRuntime`, `builtinSupport` | Validated written artifact from the browser's own language model (desktop Chrome or Edge); no dependency, worker or SDK download, and `status()` says whether it is ready, downloadable or unavailable ([guide](./runtimes.md#built-in-browser-writing)) |
| Local Ollama writing | `agent-runtime` → `runCreativeAgent` | Validated written artifact; explicitly selected eligible installed model and loopback service |
| Constrained writing output | `writing-schema` → `writingFormat`, `checkConstrainedSchema`, `maxJsonLength`, `singleSectionSchema` | The decoder-facing schema for Ollama `format`, WebLLM `response_format` or the Prompt API's `responseConstraint`, a portable-subset check and the longest JSON a schema admits; Node and browser ([guide](./runtimes.md#constrained-writing-output)) |
| Guided production | `compileAgentPrompt` and a host handoff | Prepared direction; the destination host runs Image, Video, Story, Character or Editor production |

Vision workspace descriptors identify `person-cutout`, `pose-reference` or `face-reference`. `CANVAS_LAB_AGENTS` derives its composition map from the same catalog. Writing descriptors use the five implemented output-contract IDs; declaring an unknown writer does not implement its output validation. Sketch descriptors identify a browser drawing workspace followed by a separate Studio production step.

Recipe fields and direct engine settings can differ. Use `canvasLabRecipeSettings(templateId, manifest.recipe.values)` for compositions: it merges template defaults, preserves legacy `format`, `text`, `style` and `intensity` aliases, and gives explicit canonical settings priority. Pass the resulting settings to `runCanvasLab(settings.operation, files, settings, signal)`. The engine validates its bounded settings again. Mockup Maker keeps its original image-resize recipe fields for compatibility, while its default workspace now selects device composition. See [runtime APIs and limits](./runtimes.md) for exact options and requirements.

## Normalize portable interactive recipes

`3d:scene`, `camera:effects` and `camera:avatar` (workspace contract 1.1), `music:reactive` and `frame:sculpture` (contract 1.2), the `canvas:print` (contract 1.3) and `canvas:palette` (contract 1.4) compositions, `frame:reframe` (contract 1.5) and `frame:loop` (contract 1.6) are source-reviewed bindings. Keep these operations on the host allowlist; an untrusted recipe cannot add another binding. Studio consumes the same public engine modules through thin adapters. Its dialog layout, account state, asset picker, credits and production services remain private host code.

```js
import { getAgentWorkspace, validateAgentManifest } from './src/index.mjs';
import { scene3DRecipeSettings } from './src/scene-3d.mjs';
import { createScene3DStage } from './src/scene-3d-runtime.mjs';
import { cameraRecipeSettings } from './src/camera-runtime.mjs';

export async function openInteractiveRecipe(candidate, mountedContainer, options) {
  const checked = validateAgentManifest(candidate);
  if (!checked.success) throw new Error(checked.errors.join('\n'));
  const { templateId, values } = checked.manifest.recipe;
  const workspace = getAgentWorkspace(templateId);
  if (workspace?.kind === '3d' && workspace.operation === 'scene') {
    const recipe = scene3DRecipeSettings(templateId, values);
    const stage = await createScene3DStage(mountedContainer, recipe.settings, options);
    stage.camera(recipe.camera);
    return stage; // Host closes it with dispose(), and owns PNG download/reference handoff.
  }
  if (workspace?.kind === 'camera' && ['effects', 'avatar'].includes(workspace.operation)) {
    return { settings: cameraRecipeSettings(templateId, values), workspace };
    // Render with the shared camera modules; requesting camera permission is another user action.
  }
  throw new Error('This host does not support this interactive workspace.');
}
```

Use `scene3DRecipeSettings` before rendering so `finish`, `view`, focal length and percent exposure change actual materials, camera and lighting. The normalizer preserves accepted legacy free-text material fields. `cameraRecipeSettings` maps recipe effect/look/intensity/mirror controls into bounded renderer settings. Do not interpret arbitrary recipe text as executable shader, model path or worker URL.

The scene engine either loads the installed optional `three@0.186.1` peer on creation or accepts trusted injected Three/addon modules. The camera avatar renderer requires a host-supplied pinned `THREE` module; its tracker requires a host-created worker, same-origin WASM path and verified model buffer. Review these code/assets together with their licenses before shipping. See [runtime ownership and exact APIs](./runtimes.md#interactive-3d-scenes).

## Promote a source release into Studio

OptimAI Studio bundles a reviewed, pinned SDK commit. Public pull-request checks validate the SDK; Studio integration additionally checks its own adapters and build. Approved title, description, settings, artwork and processor changes ship with that frontend release. Compatible new source catalog templates are listed from the bundled catalog without adding a second host ID map.

Merging the public repository does not alter the live site immediately. Maintainers promote the reviewed source revision through Studio integration checks and deploy its frontend. An incompatible new operation must wait for a host adapter; it should fail the compatibility gate rather than appear as a working agent. Account, billing, project and production API changes remain separate host work and may need a backend release.

Portable JSON recipes customize existing templates. Adding an example recipe to a GitHub pull request does not automatically turn it into a built-in catalog template or featured listing. Contribute the source catalog entry, implementation or supported operation binding, original artwork, declarations, schemas and relevant tests when proposing a new built-in agent. Editorial featuring remains a separate decision.

## Prepare only the selected model

`network: "none"` and `execution: "declarative"` describe the recipe's privileges. A trusted host can prepare fixed public model assets after the user selects an agent, or run inference against a validated literal-loopback service. `getModelSetupPolicy` recommends automatic setup on supported devices and manual setup for Data Saver, slow connections and large-model memory limits; it performs no network request itself. Model configuration stays in host code or host environment settings; it is never read from a recipe.

Show model size, device requirements, progress and browser storage behavior as preparation starts. In manual mode, offer Download; in unsupported mode, offer basic filters, procedural demos, canvas tools or guided direction. Camera permission is a separate explicit action. Stop/cancel a download when the workspace closes and keep retry deliberate. Allow users to browse other tools while preparation runs. Run writing jobs sequentially, expose progress and cancellation, and display model failures without substituting canned creative output. Vision work should report a missing subject when detection fails.

Connect cancellation and cleanup to every asynchronous operation. Release workers, decoded images, canvases, GPU sessions and temporary URLs after completion, failure or cancellation. The [runtime guide](./runtimes.md) explains each engine's ownership and disposal API.

## Show staged progress with one event shape

Vision, writing, frame sampling and canvas runs all report the same event: `{ stage, message, loaded?, total?, frame?, frames?, attempt?, progress? }`. Bytes are `loaded`/`total`, counted work is `frame`/`frames`, and `progress` (0–1) is derived when an engine does not give one. Render it once for every workspace:

```js
import { describeProgress, progressSteps } from '@optimai/creative-agents/progress';
import { runCanvasLab } from '@optimai/creative-agents/canvas-lab';

const controller = new AbortController();
const show = event => {
  status.textContent = describeProgress(event);        // "Downloading 3.1 MB of 5.8 MB · 53%", "Warming up", "Frame 4 of 8"
  stepper.render(progressSteps('canvas', event));      // [{ stage, label, state: 'done' | 'current' | 'pending' }]
  bar.value = event.progress ?? 0;
};
stop.onclick = () => controller.abort();
const result = await runCanvasLab('transition', files, values, { signal: controller.signal, onProgress: show });
```

Stages come from one list (`PROGRESS_STAGES`: check, download, verify, warmup, prepare, plan, generate, validate, repair, analyze, render, frame, export, ready), and `ENGINE_PROGRESS_STAGES` gives each engine's order for a stepper. `runCanvasLab` takes `{ signal, onProgress }` as its fourth argument (a bare `AbortSignal` still works) and reports prepare → render → frame (the transition strip) → export → ready. Vision events keep their old `phase` next to `stage` (the worker's `initialize` is now `warmup`) and downloads carry bytes; writing download events carry the reviewed model size as `total`; `extractFrameSamples` keeps its `(complete, total)` arguments and adds the event as a third. `normalizeProgress` reads older shapes, so a host can pass any of them through the same renderer.

Build your own engine's progress with `createProgressReporter(onProgress, { signal })`: it sends canonical, frozen events, stops reporting once the signal aborts (a cancelled run never repaints a stale status), and ignores a listener that throws. Cancellation itself stays with the engine's `signal`; check it between steps.

## Warn before a click with the capability probe

Probe once per page, then let each gallery card say what will happen before anyone opens it:

```js
import { assessAgentCapabilities, probeCreativeCapabilities } from '@optimai/creative-agents/capabilities';

const report = await probeCreativeCapabilities({ timeoutMs: 1500 });
const { status, message } = assessAgentCapabilities('model-turntable', report);
// status: 'ready' | 'limited' | 'slow' | 'unsupported'
// message: '' | 'No camera found here. Try it with a photo.' | 'Runs slower on this device.' | 'Needs WebGL, which this browser doesn’t offer.'
```

`detectCreativeCapabilities()` is the synchronous half: feature presence for every `AGENT_INPUT_NEEDS` entry plus `canvas-filter` and `webcodecs`, and device hints (`memoryGB`, `cores`, `saveData`, `effectiveType`, `reducedMotion`, `coarsePointer`). `probeCreativeCapabilities` adds the two answers that need a promise: whether a WebGPU adapter exists (a software adapter sets `gpu.fallback`) and whether any camera is attached. It never calls `getUserMedia` or asks for a permission, releases its WebGL test context at once, and keeps the synchronous answer for a step that times out or is aborted.

`assessAgentCapabilities(id, report)` reads the template's input policy: a missing hard need is `unsupported`; a small device (under 4 GB or two cores), a software GPU or Data Saver before a model download is `slow` for vision, 3D, camera, frame and browser writing; a missing optional feature (camera, recording, face tracking, WebGPU for writing) is `limited` with a line that says what still works. With no report every template reads `ready`, so server rendering shows no warnings. Pass the same report to `getModelSetupPolicy(model, modelSetupEnvironment(report))` to keep one source of device facts. The engines still check on every run; a report is for interface decisions.

## Respect reduced motion and describe every export

Every agent that moves on its own has a calm variant, and every export can carry alt text written from the settings that made it:

```js
import { createMotionPreference, describeAgentOutput, describeMotionPreference, getAgentMotion, measureFlashes, frameLuminance, reducedMotionSettings } from '@optimai/creative-agents/accessibility';

const motion = createMotionPreference({ storage: localStorage }); // follows the device; an in-app choice is kept
button.onclick = () => motion.toggle();              // or motion.set('system' | 'reduce' | 'full')
motion.subscribe(() => { button.title = describeMotionPreference(motion).detail; });
const stage = await createScene3DStage(container, settings, { motion }); // also createFrameSculptureStage
getAgentMotion('model-turntable').note;              // 'Turntable rotation pauses for reduced motion; you can still orbit by hand.'
if (motion.matches) settings = reducedMotionSettings('model-turntable', settings); // rotating: false

img.alt = describeAgentOutput('print-shop', values, { width: 1080, height: 1350 });
// 'Print Shop image, 1080 × 1350: print look halftone dots, riso inks pink + blue, ink color dark blue, …'
```

`createMotionPreference` is a `MediaQueryList` look-alike (`matches`, `change` events) over `(prefers-reduced-motion: reduce)`, so a stage that already listened to the device query accepts it unchanged; without a `motion` option the stages keep reading the device. `storage` is optional: only a choice that differs from `preference` is written (under `storageKey`), other tabs follow it, and blocked storage never throws. Create one preference per page and share it. `reducedMotionSettings(id, settings)` returns the reduced variant without adding keys a strict validator rejects: turntables and frame sculptures stop rotating, Sound Canvas gets `reducedMotion: true` (its calm cover, no beat pulse), and camera stages hold their animated effects. Still agents come back unchanged.

`createFlashLimiter` is the same WCAG 2.3.1 limiter the beat tracker uses (at most three evenly spaced flashes a second; the cap cannot be raised). To check rendered output, take `frameLuminance(imageData.data)` per frame and pass the series to `measureFlashes(series, { fps })`: it counts pairs of opposing changes of at least 0.1 relative luminance where the darker state is below 0.8, and reports the worst one-second window and `safe`. It measures frame averages, so it misses small-area and saturated-red flashes; treat it as a floor, not a certificate.

`describeAgentOutput(id, values, details)` writes at most 300 characters from the settings the engine actually read (`form-schema` roles), names colours in plain words (`colorName('#102031')` → `dark blue`), quotes titles, leaves seeds out and keeps the template title first. Pass what only the host knows in `details`: `width`, `height`, the drawn title `lines`, `media: 'video'`, `frames`, the 3D `subject` and `camera`, and `reducedMotion`.

## Play a live preview on gallery cards

Every agent has a small animated preview built from the catalog, so a gallery card can show what the agent does before anyone opens it:

```js
import { createPreviewPlayer, renderAgentPreview } from '@optimai/creative-agents/card-preview';

const player = createPreviewPlayer(canvas, 'transition-lab', { motion }); // draws the poster frame now
card.addEventListener('pointerenter', () => player.play());              // false, and still the poster, under reduced motion
card.addEventListener('pointerleave', () => player.pause());             // back to the poster
card.addEventListener('focusin', () => player.play());
card.addEventListener('focusout', () => player.pause());

renderAgentPreview('poster-lab', offscreenCtx, 1200, { width: 240, height: 135 }); // one frame, anywhere
```

`renderAgentPreview(agent, ctx, t, { width, height, reducedMotion })` draws in a 480×270 space scaled to your size. A frame depends only on the agent and `t`: the loop repeats every `PREVIEW_LOOP_MS` (4.8 s), `t = 0` is a composed poster frame, and `reducedMotion` always draws it. Previews use shapes and gradients only, with no text, fonts or images, so they look the same in every browser, worker and test. Every shape keeps its colour for the whole loop and only geometry moves (a few layers fade in slowly), so nothing flashes.

`getAgentPreview(agent)` names the motif (`grade` wipes a finished look across a picture, `iris` opens a transition, `bars` is Sound Canvas, `strip` is a guided workflow's filmstrip…) and an OKLab palette from the catalog accent; music, frame, 3D and camera agents get a dark stage. Pass a template-like object (`{ id, accent, workspace: { kind, operation } }`) to preview a community agent from its manifest; unknown IDs get the filmstrip. `createPreviewPlayer` sizes the canvas to its CSS box at up to 2× density, caps playback at 30 frames a second, and stops at once when a `motion` preference (a boolean, `createMotionPreference()` or a `MediaQueryList`) turns on reduced motion.

## Compare two results with a before/after slider

Show what a finish, a new seed or a different run actually changed, side by side on one artboard:

```js
import { compareImages, describeComparison, splitView, stepSplit } from '@optimai/creative-agents/compare';

const result = await compareImages(earlierBlob, latestBlob, { signal });   // Blobs, blob: URLs, bitmaps or ImageData
note.textContent = describeComparison(result);   // "Small changes to 4% of the image · structure 93% kept"
const view = splitView(slider.value / 100);       // the earlier layer sits over the latest one
earlierImage.style.clipPath = view.clipPath;      // "inset(0 50% 0 0)"
divider.style.left = `${view.position * 100}%`;
handle.addEventListener('keydown', event => { const next = stepSplit(position, event.key); if (next !== undefined) setPosition(next); });
```

`compareOutputs(a, b, options)` measures two RGBA buffers (`ImageData` or `{ data, width, height }`) on one grid: `a`'s aspect, no larger than either image, and at most `maxSide` (512 by default) on the long side, so a 4K export costs the same as a thumbnail. Transparent pixels are read over mid grey. It returns `changed` (the share of pixels whose largest channel moved more than `threshold`, 8 by default), `meanDelta` and `maxDelta` (0–1), `psnr` in dB (`Infinity` when identical), `ssim` (SSIM-lite: the mean SSIM of half-overlapping 8 × 8 windows on luma; 1 is the same structure), `deltaE` (the mean OKLab distance), `overall` (the same colour shift and structure on a grid of at most 24 pixels, where grain, dither and halftone dots average out), `bounds` (the changed region in `a`'s pixels) and, with `{ diff: true }`, an RGBA heatmap of the change. Different sizes still compare (`sameSize: false`); `b` is stretched to `a`'s aspect.

`compareImages` is the browser path: it decodes each source once straight onto the comparison grid, reports `width`, `height` and `bounds` in `a`'s full pixels, closes the bitmaps it opened and stops when `signal` aborts. `describeComparison` says *Identical*, *No visible change* (only sub-threshold noise), *Small changes to …*, *Same picture with new grain or texture across …* (as when only a Print Shop or Glitch Cut seed changed), *Changed …* or *A new look across …*, with the share of the image and how much structure was kept. `splitView(position, width, height, { orientation })` gives the visible before and after rectangles, the divider line and the CSS `clipPath`; `stepSplit` moves a custom handle by 5% per arrow key, 20% per Page key, and to the ends on Home and End.

## Export video with WebCodecs or the recorder

Ask once which path this browser can take, then encode frame by frame or record in real time:

```js
import { probeVideoExport, exportCanvasVideo, exportFrameCount, videoExportFilename, saveBlob } from '@optimai/creative-agents/video-export';

const mediabunny = await import('mediabunny').catch(() => null);        // optional peer, pinned 1.62.1
const probe = await probeVideoExport({ width: 1280, height: 720, fps: 30, audio: true, mediabunny });
const video = await exportCanvasVideo({
  probe, mediabunny, canvas, fps: 30, frames: exportFrameCount(song.duration, 30), audio: decodedSong,   // an AudioBuffer
  render: (frame, seconds) => drawFrameAt(seconds), signal, onProgress: event => showProgress(event),
});
saveBlob(video.blob, videoExportFilename(title, video.mime, { suffix: '· visualizer' }));   // video.engine: 'webcodecs' | 'recorder'
```

`probeVideoExport` resolves to `{ engine, container, mime, extension, videoCodec, audioCodec, recorderType, reason }`. With WebCodecs and the peer it tries MP4 (H.264, then VP9, AV1, HEVC; AAC, then Opus) before WebM (VP9, VP8, AV1; Opus), using the peer's `canEncodeVideo`/`canEncodeAudio` or the browser's `isConfigSupported`. `recorderType` is always the best MediaRecorder type; `reason` says why WebCodecs was skipped (`webcodecs-missing`, `muxer-missing` or `codec-missing`). Sides must be even and at most 4096 pixels.

`encodeCanvasVideo` calls `render(frame, seconds)` for each frame, adds it with an exact timestamp and reports the shared progress shape (`prepare`, `frame` N of M, `export`, `ready`). It does not depend on playback, so it keeps working in a background tab and never drops a frame. Cancelling, a render error or an encoder error cancels the output, so a partial file is never returned; a file over `maxBytes` (128 MiB by default) is refused.

`exportCanvasVideo` takes the probe and runs the path it chose with the same `render(frame, seconds)` contract, so a host writes one export. On the recorder path it calls `recordCanvasVideo`, which draws each frame and holds it for 1/fps of wall-clock time while MediaRecorder writes it. An `AudioBuffer` plays into the recording from frame 0, never through the speakers (`audioTracks` adds live tracks instead). The tab must stay visible, since hidden tabs slow timers. If WebCodecs fails mid-way (`encoder-failed`) and the probe named a recorder type, the export restarts once on the recorder; pass `fallback: false` to surface the error instead. The result's `engine` says which path made the file.

Add `finish` to colour or print every frame of any export: a grade, then a LUT, then a print look, with the settings [`frame`](./runtimes.md#camera-and-video-frames-on-the-graphics-card) takes.

```js
const video = await exportCanvasVideo({ probe, mediabunny, canvas, frames, fps: 30, render,
  finish: { grade: 'warm', lut: filmLut('golden'), amount: 0.7, print: null, pixels } });   // pixels: a shared createGpuPixelProcessor result (optional)
```

Your `canvas` is left alone; the encoder reads a second 2D canvas, so an export carries on if the graphics card is lost and the CPU takes over. Without WebGPU the same finish runs on the CPU, slower. A recording runs in real time, so a finish that takes longer than one frame is refused before it starts (`finish-too-slow`); any other failure is `finish-failed`. `createVideoFinisher(canvas, finish)` is the same step for your own encoder: draw, `await finisher.apply()`, read `finisher.canvas`.

To render a song frame by frame, decode it once (`await audioContext.decodeAudioData(bytes)`) and read it with `createOfflineAnalyser` from `@optimai/creative-agents/offline-analyser`. `analyser.getByteFrequencyData(bytes, seconds)` gives the bytes a live `AnalyserNode` with the same settings would show at that moment, so the export draws the same picture as playback. Read times in order and call `reset()` before another export. For Sound Canvas looks, `createMusicReactiveRenderer` from `music-reactive` wraps the analyser, beat tracker and smoothing into `draw(ctx, frame)`; see [music and motion](./MUSIC-MOTION.md).

Transition Lab has a ready clip: `createTransitionClip(files, values, { width, seconds, hold })` from `canvas-lab` opens both shots with the same smart crop and style as a run and returns `{ canvas, width, height, seconds, style, draw(frame, frames), close() }`. Each shot holds still for `hold` (15%) of the clip at both ends, and the move between them eases with the recipe pace (`transitionClipTime` gives the raw time). Pass `render: frame => clip.draw(frame, frames)` to `exportCanvasVideo` and `close()` the clip afterwards. The [playground](../examples/playground/README.md) exports this way. Frame Sculpture's `stage.turntable()` returns the same shape for an orbit of the framed view ([music and motion](./MUSIC-MOTION.md#frame-sculpture-frame-sculpture)).

For the real-time path, `chooseRecorderType` picks a MediaRecorder type, `readMediaForExport` buffers a whole source with a byte cap (64 MiB by default), `waitMediaReady` and `rewindMedia` wait for real `canplay` and `seeked` events, and `waitForExportSetup` wraps a `resume()` or `play()` promise that may never settle with a cancel and a timeout. `checkExportDuration` returns `null`, `'unreadable'` or `'too-long'` (over five minutes by default). Every failure is a `VideoExportError` with a stable `code` (`source-too-large`, `encoder-failed`, `unsupported`…) and a plain English default `message`. Each wait helper takes injectable `timers` for tests.

## Render settings from the form schema

Build settings forms, docs tables and host checks from one schema instead of copying field IDs and choices:

```js
import { getAgentFormSchema, listFormFields } from '@optimai/creative-agents/form-schema';

const schema = getAgentFormSchema('poster-lab');      // JSON Schema 2020-12 for recipe `values`
for (const group of schema['x-ui'].groups) {          // content, look, color, layout, motion (non-empty, in order)
  renderHeading(group.title);
  for (const field of listFormFields(schema).filter(entry => entry.group === group.id)) renderControl(field);
}
```

Each property has the same bounds `validateRecipeValues` enforces (`enum`, `minimum`/`maximum`, `maxLength`, the hex `pattern` for colors), a `title`, a `default` and an `x-ui` object:

| Hint | Values |
| --- | --- |
| `control` | `text`, `textarea`, `select`, `color` (hex settings), `slider`, `stepper` (ranges of 12 or less), `number` (wide ranges such as pixel sizes), `seed` (offer a reroll) |
| `step` | Number controls only; `1` for whole-number settings |
| `group`, `order` | Where the setting goes; `x-ui.order` lists every setting in display order, aliases after the setting they stand in for |
| `role` | `engine` (the on-device workspace reads it), `alias` (an older recipe name used only when `aliasOf` is missing, such as Poster Lab's `format` for `ratio`), `brief` (shapes the prepared brief only), `unused` (reaches neither; only possible for unreviewed templates) |

Alias and brief settings in on-device workspaces carry a `description` that says so, which a builder can show as a hint. `getAgentFormSchema` also accepts a template object, so a host can check a candidate before promoting it: refuse `unused` roles and controls it cannot draw, and run every `engine` choice and endpoint through the engine's normalizer. `plainFormSchema` drops the `x-` hints for strict validators; the [MCP adapter](./mcp.md) builds each tool's `values` schema from it. Schemas are fresh plain JSON on every call and describe saved recipe values only; engine-only settings (for example a canvas title's `ink`) stay outside v1 recipes.

## Read form controls and share playground links

`@optimai/creative-agents/playground` holds the small rules every settings form needs, so a host draws controls and the SDK decides what a value means. The [Agent Playground](../examples/playground/README.md) is built from these alone:

```js
import { formDefaults, readFormValue, colorInputValue, rerollSeed, playgroundRunPlan, encodePlaygroundState, decodePlaygroundState, listPlaygroundAgents } from '@optimai/creative-agents/playground';

const schema = getAgentFormSchema('glitch-cut'), fields = listFormFields(schema);
let values = formDefaults(schema);                                  // { effect: 'block displacement', amount: 35, seed: 1, … }
values.amount = readFormValue(fields.find(f => f.id === 'amount'), input.value); // '' → default, '500' → 100, '41.6' → 42
values.seed = rerollSeed(fields.find(f => f.id === 'seed'), values.seed);        // always a new look within bounds
const plan = playgroundRunPlan('glitch-cut', values);               // { runner: 'canvas-lab', operation: 'glitch', settings }
location.hash = encodePlaygroundState({ agent: 'glitch-cut', values }); // agent=glitch-cut&seed=48213
```

`readFormValue(field, raw)` turns what a control holds into a value the recipe validator accepts: numbers are parsed, rounded and clamped, and an empty or unreadable number falls back to the default instead of becoming `0`; a choice outside the list and a malformed hex fall back; text is cut to its limit. Pass `{ partial: true }` on each keystroke of a hex text box so `#3a` survives while someone types, and read it again without it when the field loses focus. Number boxes read best the same way: keep typing free and snap on `change`. `colorInputValue` gives an `<input type="color">` the `#rrggbb` it insists on (`#abc` expands).

`listPlaygroundAgents()` lists every agent a form alone can run (canvas and vision), with its `runner` (`canvas-lab`, `local-tool` or `vision`), its file `inputs` from the input policy and, for vision, the pinned model to set up first. `playgroundRunPlan(id, values)` validates the values and returns the call to make: engine settings for `runCanvasLab` (v1 aliases mapped), the defaults plus values for `runLocalTool`, or `normalizeVisionValues` options and the model for `runBrowserVision`.

`encodePlaygroundState` writes a short query string with the agent and only the settings that differ from its defaults; it refuses values a recipe would refuse and links over 4096 characters. `decodePlaygroundState` reads a hash or query as untrusted text: unknown agents give `null`, and each setting is kept only when it reads back exactly, so a clamped number, an unknown key or a choice from another agent is listed in `dropped` and left at its default instead of being changed silently. Images never go in a link.

## List the starter kits

`@optimai/creative-agents/starter-kits` is the catalog behind `npm run create -- --kit`. It reads no files, so a host can show the kits, or build a kit folder itself, without Node.js:

```js
import { listStarterKits, starterKitCommand, planStarterKit, starterKitVariables, fillStarterFile } from '@optimai/creative-agents/starter-kits';

for (const kit of listStarterKits()) console.log(kit.title, kit.runtime, starterKitCommand(kit)); // npm run create -- --kit poster-app
const plan = planStarterKit('poster-app', { name: 'my-poster' });             // { folder: 'my-poster', files: [{ path, template: 'kits/poster-app/…' }] }
const variables = starterKitVariables('poster-app', { name: 'my-poster', sdkPath: '../..' });
const html = fillStarterFile(templateText, variables);                       // fills {{NAME}}, {{TITLE}}, {{SDK_PATH}}, {{IMPORT_MAP}}…
```

Each kit names the catalog `agents` it is built on and the public `subpaths` it imports; `starterKitImportMap(kit, sdkPath)` maps exactly those subpaths for a page with no bundler. `sdkPath` must be a relative folder (forward slashes, no scheme or root), names must be lowercase and hyphenated, and an unknown or unfilled `{{PLACEHOLDER}}` throws, so a kit is never written half-filled.

## Keep run records and remix exact settings

Give every result a run record, so a creator can return to it, compare it and remix it with the exact settings that drew it:

```js
import { createRunHistory, createRunRecord, digestInputs } from '@optimai/creative-agents/run-record';
import { canvasLabRecipeValues } from '@optimai/creative-agents/canvas-lab';

const history = createRunHistory({ limit: 8, settleMs: 1500 });
const inputsDigest = await digestInputs(files);            // bytes only, in order; names never count
const record = createRunRecord({ templateId: 'glitch-cut', settings, sdkVersion: '0.5.0', inputsDigest, output: { width, height } });
const { evicted } = history.add(record, URL.createObjectURL(blob));
for (const entry of evicted) URL.revokeObjectURL(entry.attachment);
const { values, extra } = canvasLabRecipeValues(record.templateId, record.settings);   // Remix: v1 recipe values
```

`record.hash` covers the template, canonical settings, seed, SDK version and input digest (not `createdAt` or `output`), so the same run gets the same hash in every browser. `digestInputs` uses SHA-256, or a 64-bit `h64:` hash without Web Crypto. `parseRunRecord` reads shared JSON and throws when its contents no longer match its hash; `verifyRunRecord` returns a boolean.

`createRunHistory` keeps runs newest first and never twice: adding a hash it already has moves that run to the front. With `settleMs`, a run made within that time of the previous one replaces it, so a slider drag leaves one entry; `settle()` keeps the newest run (call it on export). Release each `evicted` attachment.

Audio and video need no special path: `digestInputs` reads a clip above 128 KB by its type, size and first and last 64 KB (`MEDIA_DIGEST_WINDOW`), so a ten-minute song digests at once and the record stays stable. Pass `{ media: file, duration }` when you know the length in seconds (it joins the digest, to the millisecond), or `bounded: false` to read every byte. A change only in the middle of a long clip keeps its digest; that is the trade for not reading the whole file.

To keep the strip across a reload, save it to Web Storage after each run and load it when the workspace opens:

```js
import { loadRunHistory, saveRunHistory } from '@optimai/creative-agents/run-record';

const key = 'my-app.runs.glitch-cut', small = new Map();      // record hash → a 64 px JPEG data URL (≈2–3 KB)
small.set(record.hash, tinyCanvas.toDataURL('image/jpeg', 0.7));
saveRunHistory(history, sessionStorage, key, { attachment: (url, run) => small.get(run.hash) });
// → { saved, trimmed, dropped, chars, error }

loadRunHistory(history, sessionStorage, key, {
  attachment: value => { if (!String(value).startsWith('data:image/')) throw new TypeError('no picture'); return value; },
});
// → { loaded, skipped, evicted, error }
```

`saveRunHistory` never throws for storage. It trims the oldest runs to `maxChars` (256K characters by default), halves the list each time the storage refuses a write (full, or a private window) and names the last refusal in `error`. A per-run `attachment` value over 4 KB is left out of that run (`dropped`) instead of failing the save, and an empty history removes the key. `loadRunHistory` leaves the history alone when nothing is saved. It removes a broken save, and keeps a save written by a newer SDK for the page that wrote it (`error: 'RangeError'`). An `attachment` function that throws skips that run, so a run whose thumbnail did not fit is not shown without one. Keep thumbnails small, and leave live-camera runs out of storage if a face should not outlive the page.

Underneath, `toJSON({ attachment })` gives plain JSON (records and times; preview URLs never go in unless mapped to a small value of at most 4 KB) and `fromJSON(value, { attachment })` reads it back. `fromJSON` re-checks every record with `parseRunRecord`, skips a changed, duplicate or malformed one, keeps the newest `limit`, and hands back the runs it replaced as `evicted`. Loaded runs are settled, so a new run never replaces one.

For Remix, `canvasLabRecipeValues` turns canvas engine settings back into the template's v1 recipe values (engine names such as `push` become recipe names such as *camera move*) and returns the engine-only settings that differ from the defaults as `extra`; `runRecipeValues` does the same split for any template without aliases. A run record is provenance, not a manifest.

### Remix links

`encodeRecipeLink({ templateId, values, hash })` makes a URL-safe token (≤ 2048 characters, deflated when shorter, deterministic) from validated recipe values and the run hash. Free text stays out unless `includeText: true`; pictures never travel. `decodeRecipeLink(urlOrToken)` re-validates every value and names the rest in `dropped`. Reopen with `canvasLabRecipeSettings(link.templateId, link.values)`; the same images then give the same `hash`.

## Design around the actual result

Use one clear primary action for each step: choose input, run, review and export. Name the output accurately, for example **Export PNG**, **Write storyboard**, or **Continue in Story Studio**. A still-image transition preview is a PNG, and a prepared video brief is direction for an editor.

Preserve user inputs after a failure and explain the next recovery step. Support labeled controls, keyboard use, visible focus, readable text, reduced motion and small screens. Verify export, retry, cancellation and no-subject flows in a real browser in addition to controlled tests.

Canvas and model runtimes do not need a Studio account. If your application hands off paid production or publishing, display the selected references, destination, preview and applicable cost before that action. Account access, billing, project persistence and publishing belong to the host; an agent's prose cannot authorize them.

## Extend the contract deliberately

| Change | Required work |
| --- | --- |
| Remix a reviewed recipe | Keep a known template ID, approved values and v1 capability fields; validate and share JSON |
| Add a new operation or model | Contribute implementation, declarations, contract changes, tests and documentation; release and integrate reviewed source |
| Add MCP client support | Configure the local [stdio adapter](./mcp.md); authorize prepared direction and explicit writing runs in the client |
| Offer agents from your own MCP server or list them in your docs | `mcp-tools` → `mcpToolDefinitions`, `prepareMcpResult`, `mcpRecipeExports`: the adapter's own definitions with output schemas, icons and a stable order, plus a remix link and batch plan per call ([guide](./mcp.md#build-your-own-mcp-tools)) |

Keep stable agent IDs and increment a recipe's `version` when releasing a revision. A breaking manifest format needs a new `schemaVersion` and a deliberate migration. Legacy Tool-named exports and manifests remain aliases of the v1 Agent contract, so saved recipes can reopen.

Unknown template IDs are rejected. JSON import cannot install a new capability; new source requires maintainer review and a host that bundles it. Follow [CONTRIBUTING.md](../CONTRIBUTING.md#new-reviewed-operations) for source changes, including generated schemas, model/dependency licenses and hardware requirements.

The `music/reactive` and `frame/sculpture` adapters are installed with workspace contract 1.2. Contract 1.3 adds the `print` canvas operation (Print Shop) and contract 1.4 the `palette` operation (Palette Pull); a host that bundles `canvas-lab` runs them through `runCanvasLab` like the other compositions. Contract 1.5 adds the `reframe` frame operation (Vertical Reframe): it takes one video (no stills, no WebGL) and runs on the `reframe` and `video-export` subpaths ([vertical reframe](./runtimes.md#vertical-reframe)). Contract 1.6 adds the `loop` frame operation (Perfect Loop): one video, no WebGL, no sound, on the `loop` and `video-export` subpaths ([perfect loop](./runtimes.md#perfect-loop)). See [music and motion engines](./MUSIC-MOTION.md) for their host lifecycle and export contracts.
