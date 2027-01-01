// Consumer sample for `npm run typecheck`. It is compiled, never run: the calls a
// host or an AI coding agent writes first, imported by package name so the
// `exports` map and every `types` condition are exercised. Lines marked
// `@ts-expect-error` are mistakes the declarations must keep rejecting; if one
// starts to compile, the gate fails.
import {
  AGENT_CATALOG, AGENT_WORKSPACE_CONTRACT_VERSION, compileAgentPrompt, createAgentManifest, getAgentInputPolicy,
  getAgentTemplate, getAgentWorkspace, validateAgentManifest, validateRecipeValues,
  type AgentExecutionKind, type AgentManifest, type AgentWorkspace,
} from '@optimai/creative-agents';
import { getAgentFormSchema, listFormFields, plainFormSchema, type FormControl } from '@optimai/creative-agents/form-schema';
import { contrastRatio, mixColors, pickLegibleColor, toOklch } from '@optimai/creative-agents/color';
import { getToolOutputSize, runLocalTool, validateLocalImageFile } from '@optimai/creative-agents/browser-runtime';
import { describeProgress, progressSteps, type ProgressEvent } from '@optimai/creative-agents/progress';
import { createRunHistory, createRunRecord, decodeRecipeLink, digestInputs, MEDIA_DIGEST_WINDOW, type SavedRunHistory, encodeRecipeLink, verifyRunRecord, type RecipeLink, type RunRecord } from '@optimai/creative-agents/run-record';
import type { BatchRecipeInput } from '@optimai/creative-agents/batch';
import { mcpRecipeManifest, mcpToolDefinitions, prepareMcpResult, type McpPreparedResult, type McpToolDefinition } from '@optimai/creative-agents/mcp-tools';
import { createFlashLimiter, prefersReducedMotion } from '@optimai/creative-agents/accessibility';
import { createAnalyserPump, createBeatTracker, estimateTempo } from '@optimai/creative-agents/beat-tracker';
import type { Scene3DController } from '@optimai/creative-agents/scene-3d-runtime';
import { createOfflineAnalyser } from '@optimai/creative-agents/offline-analyser';
import { createLiveFinisher, exportCanvasVideo, probeVideoExport } from '@optimai/creative-agents/video-export';
import { createTransitionClip } from '@optimai/creative-agents/canvas-lab';
import { createMusicReactiveRenderer } from '@optimai/creative-agents/music-reactive';
import { createLyricsTrack, parseLyrics } from '@optimai/creative-agents/lyrics';
import { FRAME_SCULPTURE_TURNTABLE, type FrameSculptureController } from '@optimai/creative-agents/frame-sculpture';
import { safeZoneOverlays, type SafeZonePreset } from '@optimai/creative-agents/safe-zone';
import { checkSafeZone } from '@optimai/creative-agents/verify';
import { checkPaletteDistinct, describeColorVision, simulateColorVision, type ColorVisionType } from '@optimai/creative-agents/color-vision';
import { paletteFiles, readAse, buildPalette, type Palette } from '@optimai/creative-agents/palette';
import { createAssetIndex, loadAssetIndex, readImageFeatures, type AssetSearchResult } from '@optimai/creative-agents/asset-search';
import { createAssetEmbedder, siglipMatchChance, assetEmbedderPlan, type AssetEmbedderOrt } from '@optimai/creative-agents/asset-embedder';
import { drawSplatPreview, prepareSplatPreview, readSplatFile, renderSplats, splatBounds, splatOrbitCamera, writeSplatFile, SPLAT_VIEWS, type Splats } from '@optimai/creative-agents/splat';
import { runCanvasLab } from '@optimai/creative-agents/canvas-lab';
import { prepareCreativeAgentTask } from '@optimai/creative-agents/agent-runtime';
import { createReframeRenderer, drawReframeComparison, drawReframedFrame, planReframe, planVideoReframe, prepareReframeExport, reframeOutputSize, reframeRecipeSettings, reframeWindowAt, type ReframePlan } from '@optimai/creative-agents/reframe';
import { decodeMediaAudio, seekMedia } from '@optimai/creative-agents/video-export';
import { createLoopRenderer, describeLoop, drawLoopTimeline, findLoop, loopFrameAt, loopRecipeSettings, loopRunOutput, planVideoLoop, renderLoopFrame, type Loop, type LoopRunOutput } from '@optimai/creative-agents/loop';
import { checkConstrainedSchema, maxJsonLength, writingFormat } from '@optimai/creative-agents/writing-schema';
import { PRINT_DOTS, printPixels, printScreen, resolvePrint, type PrintDot } from '@optimai/creative-agents/print';
import { PRINT_REGISTERS } from '@optimai/creative-agents/canvas-lab';

// Build and validate a recipe.
const recipe: AgentManifest = createAgentManifest('poster-lab', { id: 'sunrise-poster', title: 'Sunrise Poster', brief: 'Warm first light.' });
recipe.recipe.values = { ratio: '9:16', treatment: 'cinema' };
const checked = validateAgentManifest(recipe);
export const prompt: string = checked.success ? compileAgentPrompt(checked.manifest) : checked.errors.join('\n');
export const problems: string[] = validateRecipeValues('poster-lab', recipe.recipe.values);
// @ts-expect-error a failed validation carries no manifest
export const unchecked: AgentManifest = checked.manifest;
// @ts-expect-error recipes cannot grant themselves network access
recipe.capabilities.network = 'all';
// @ts-expect-error recipe values are strings or numbers, never code or objects
recipe.recipe.values.run = () => 1;
// @ts-expect-error the manifest version is fixed at 1.0
recipe.schemaVersion = '2.0';

// Read the catalog.
export const kinds: AgentExecutionKind[] = AGENT_CATALOG.map(agent => agent.executionKind);
export const contract: '1.6' = AGENT_WORKSPACE_CONTRACT_VERSION;
const workspace: AgentWorkspace | undefined = getAgentWorkspace('poster-lab');
export const operation: string | undefined = workspace && workspace.kind !== 'workflow' ? workspace.operation : undefined;
export const maxFiles: number = getAgentInputPolicy('poster-lab')?.maxFiles ?? 0;
// @ts-expect-error catalog entries are read-only
AGENT_CATALOG[0].id = 'changed';
// @ts-expect-error an unknown id returns undefined, so the title needs a guard
export const title: string = getAgentTemplate('nope').title;

// Build a settings form and an MCP tool list from the same schema.
const schema = getAgentFormSchema('poster-lab');
export const controls: FormControl[] = listFormFields(schema).map(field => field.control);
export const strict: Record<string, unknown> = plainFormSchema(schema).properties;
export const tools: McpToolDefinition[] = mcpToolDefinitions({ ids: ['poster-lab'], run: false });
export const exported: AgentManifest = mcpRecipeManifest('poster-lab', { ratio: '1:1' });
export const prepared: Promise<McpPreparedResult> = prepareMcpResult('print-shop', { angle: 30 }, '', { remixUrl: null });
export const planned: Promise<BatchRecipeInput | undefined> = prepared.then(result => result.batch);
// @ts-expect-error tools are read-only by contract
tools[0].annotations.readOnlyHint = false;

// Run engines in a browser.
export async function render(files: File[], signal: AbortSignal): Promise<Blob> {
  const rejected: string | null = validateLocalImageFile(files[0]);
  if (rejected) throw new Error(rejected);
  const size = getToolOutputSize('image-resize', { width: 1200, height: 800 }, { ratio: '1:1' });
  const resized = await runLocalTool('image-resize', files, { width: size.width, height: size.height }, signal);
  const poster = await runCanvasLab('poster', files, { title: 'Rise early' }, { signal, onProgress: (event: ProgressEvent) => void describeProgress(event) });
  // @ts-expect-error the operation is a reviewed name, not free text
  await runLocalTool('run-script', files, {});
  return poster.width > resized.width ? poster.blob : resized.blob;
}
export const steps: string[] = progressSteps('canvas', { stage: 'render' }).map(step => step.label);

// Color, provenance and motion helpers.
export const ink: string = pickLegibleColor(['#101418', mixColors('#101418', '#ffffff', 0.2)], { prefer: '#c6f87d' }).color;
export const readable: boolean = contrastRatio(ink, '#101418') >= 4.5;
export const [lightness, chroma, hue]: [number, number, number] = toOklch('#c6f87d');
const record: RunRecord = createRunRecord({ templateId: 'poster-lab', settings: { ratio: '9:16' }, sdkVersion: '0.5.0' });
export const intact: boolean = verifyRunRecord(record);
export async function clipHistory(clip: Blob): Promise<SavedRunHistory> {
  const inputsDigest = await digestInputs([{ media: clip, duration: 12.5 }, 'caption'], { bounded: true });
  const history = createRunHistory<{ url: string }>({ limit: 8 });
  history.add(createRunRecord({ templateId: 'sound-canvas', settings: { bars: MEDIA_DIGEST_WINDOW }, inputsDigest }), { url: 'blob:x' });
  const saved = history.toJSON({ attachment: value => value.url.length });
  const { loaded, skipped } = createRunHistory<{ url: string }>().fromJSON(saved, { attachment: () => ({ url: '' }) });
  // @ts-expect-error a media input names its clip as media
  void digestInputs([{ clip }]);
  return loaded + skipped ? saved : history.toJSON();
}
// @ts-expect-error a run record is immutable once hashed
record.hash = 'tampered';
export const calm: boolean = prefersReducedMotion();
export const limiter: ReturnType<typeof createFlashLimiter> = createFlashLimiter();
export const tracker: ReturnType<typeof createBeatTracker> = createBeatTracker();
export const pump = createAnalyserPump({ frequencyBinCount: 1024, getByteFrequencyData(out: Uint8Array) { out.fill(0); } }, tracker);
export const pumped: number = (pump.take()?.beats ?? 0) + (pump.sample(16)?.bpm ?? 0) + estimateTempo([0, 350, 700, 1050], { octaveCheck: false }).bpm;
export const stopPump: () => void = pump.start(() => 0, { requestFrame: () => 1 });
export type Stage = Scene3DController;
// Frame-by-frame export: the offline analyser feeds a renderer, the probe picks the path.
const song = createOfflineAnalyser({ sampleRate: 48000, channels: [new Float32Array(48000)] }, { smoothingTimeConstant: 0 });
export const bytes: Uint8Array = song.getByteFrequencyData(new Uint8Array(song.frequencyBinCount), 0.5);
// @ts-expect-error frequency bytes need a Uint8Array, not a number array
song.getByteFrequencyData([0, 0], 0);
export async function exportTransition(files: File[]): Promise<'webcodecs' | 'recorder'> {
  const clip = await createTransitionClip(files, { transition: 'light wipe' }, { width: 1280 });
  const probe = await probeVideoExport({ width: clip.width, height: clip.height, fps: 30, audio: false });
  const video = await exportCanvasVideo({ probe, canvas: clip.canvas, frames: 72, render: frame => clip.draw(frame, 72), finish: { grade: 'warm', print: { look: 'riso', scale: 2 }, overlay: (ctx, frame, seconds) => { ctx.fillText(`${frame} ${seconds.toFixed(1)}`, 20, 20); } } });
  clip.close();
  return video.engine;
}
export function songVideo(song: AudioBuffer, ctx: CanvasRenderingContext2D): number {
  const renderer = createMusicReactiveRenderer(song, { fps: 30, look: 'aurora', beatSync: true });
  renderer.draw(ctx, 0);
  renderer.draw(ctx, 0, { layer: 'words' });
  // @ts-expect-error a frame has a picture and its words, nothing else
  renderer.draw(ctx, 0, { layer: 'title' });
  // @ts-expect-error frames are drawn onto a 2D context, not a canvas element
  renderer.draw(ctx.canvas, 1);
  return renderer.frames;
}
export function orbit(stage: FrameSculptureController): HTMLCanvasElement {
  const spin = stage.turntable({ edge: 1280, degrees: -360 });
  spin.draw(0, FRAME_SCULPTURE_TURNTABLE.seconds * FRAME_SCULPTURE_TURNTABLE.fps);
  spin.close();
  return spin.canvas;
}
export async function swatches(photo: File, bytes: Uint8Array): Promise<Blob[]> {
  const { palette } = await runCanvasLab('palette', [photo], { count: 6, sort: 'by hue' });
  const imported: Palette = buildPalette(readAse(bytes).colors.map(color => color.hex), { sort: 'lightness' });
  // @ts-expect-error a palette exports css, json, ase or gpl only
  paletteFiles(imported, { formats: ['svg'] });
  const view: ColorVisionType = 'deutan', seen: Uint8ClampedArray = simulateColorVision(new Uint8ClampedArray(4), { type: view });
  // @ts-expect-error colour vision types are protan, deutan and tritan
  simulateColorVision(seen, { type: 'red' });
  const words: string = describeColorVision(checkPaletteDistinct((palette ?? imported).colors));
  if (!words) return [];
  return paletteFiles(palette ?? imported).map(file => new Blob([file.data], { type: file.type }));
}
export function clearOfApps(title: { x: number; y: number; width: number; height: number }, frame: { width: number; height: number }): string[] {
  const preset: SafeZonePreset = 'vertical';
  // @ts-expect-error a zone and a preset cannot be combined
  checkSafeZone([title], { preset, zone: title });
  return checkSafeZone([title], { preset, frame }).pass ? [] : safeZoneOverlays(preset, frame).map(part => part.label);
}
export function ollamaRequest(brief: string): { format: Record<string, unknown> | 'json'; fits: boolean } {
  const task = prepareCreativeAgentTask({ templateId: 'storyboard-builder', values: { scenes: 6 }, brief });
  const { format } = writingFormat(task, { provider: 'ollama', version: '0.12.3' });
  const web: string = writingFormat(task, { provider: 'webllm' }).response_format.schema;
  const constraint: Record<string, unknown> = writingFormat(task, { provider: 'builtin' }).responseConstraint;
  void constraint;
  // @ts-expect-error writing formats exist for ollama, webllm and builtin only
  writingFormat(task, { provider: 'cloud' });
  return { format, fits: task.fitsBudget && !checkConstrainedSchema(task.decodingSchema).length && maxJsonLength(JSON.parse(web)) < Infinity };
}

export function findShot(bitmap: ImageBitmap, saved: string): readonly AssetSearchResult[] {
  const { index } = loadAssetIndex(saved, { model: 'demo-clip@1' });
  index.add({ id: 'new', name: 'red-car.jpg', features: readImageFeatures(bitmap, bitmap.width, bitmap.height), vector: new Float32Array(512) });
  // @ts-expect-error asset ids are strings
  createAssetIndex().add({ id: 7 });
  const { results, unmatched } = index.search('the red car', { vector: [0.1, 0.2], limit: 5 });
  return unmatched.length ? results.filter(result => result.matches.includes('red')) : results;
}

export async function searchByMeaning(ort: AssetEmbedderOrt, pixels: ImageData, words: string): Promise<readonly AssetSearchResult[]> {
  const embedder = createAssetEmbedder({ ort, onProgress: event => void event.part });
  const index = createAssetIndex({ model: embedder.index });
  index.add({ id: 'a', vector: await embedder.embedImage(pixels) });
  // @ts-expect-error q8 is a precision, not a device
  assetEmbedderPlan({ vision: { device: 'q8' } });
  const { bytes } = assetEmbedderPlan({ gpu: true });
  void bytes;
  return index.search(words, { vector: await embedder.embedText(words), calibrate: siglipMatchChance }).results;
}

export function previewSplat(file: ArrayBuffer, pixels: ImageData): { splats: Splats; small: ArrayBuffer } {
  const splats = readSplatFile(file);
  const camera = splatOrbitCamera(splatBounds(splats), { yaw: 30, up: '-y' });
  renderSplats(splats, pixels, camera, { background: '#151719' });
  // @ts-expect-error up must be a named axis
  splatOrbitCamera(splatBounds(splats), { up: 'x' });
  return { splats, small: writeSplatFile(splats) };
}

export function splatStill(file: ArrayBuffer, canvas: HTMLCanvasElement, yaw: number): number {
  const preview = prepareSplatPreview(file, { budget: 120_000 });
  const { ms } = drawSplatPreview(canvas, preview, { ...SPLAT_VIEWS.isometric, yaw, up: preview.shade === 'points' ? 'y' : '-y' });
  // @ts-expect-error views are named, not numbered
  void SPLAT_VIEWS.back;
  return ms + preview.shown;
}

export async function liveSplat(stage: Scene3DController, file: ArrayBuffer): Promise<number> {
  const result = await stage.importSplat(file, 'garden.ply', { budget: 150_000 });
  stage.splatUp(result.up === '-y' ? 'z' : '-y');
  // @ts-expect-error up must be a named axis
  stage.splatUp('x');
  return result.shown;
}

const remixToken: Promise<string> = encodeRecipeLink({ templateId: 'glitch-cut', values: { amount: 60 }, hash: null }, { includeText: false });
const remixLink: Promise<RecipeLink> = decodeRecipeLink('r1j.e30');
void remixToken; void remixLink;

export function reframe(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, thumbs: ImageData[]): number {
  const plan: ReframePlan = planReframe(thumbs.map((t, i) => ({ time: i / 10, data: t.data, width: t.width, height: t.height })), { aspect: '4:5', mode: 'hold' });
  planReframe([{ subject: { x: 0.4, y: 0.5 }, faces: [{ x: 0, y: 0, width: 0.1, height: 0.1 }] }], { aspect: 0.5625, sourceWidth: 1920, sourceHeight: 1080 });
  // @ts-expect-error mode is follow or hold
  planReframe([], { mode: 'zoom' });
  drawReframedFrame(ctx, video, reframeWindowAt(plan, video.currentTime));
  return reframeOutputSize(1920, 1080, '9:16').width + plan.shots;
}
export async function reframeVideo(file: File, video: HTMLVideoElement, preview: CanvasRenderingContext2D, out: CanvasRenderingContext2D, signal: AbortSignal): Promise<string> {
  const settings = reframeRecipeSettings({ aspect: '4:5', framing: 'hold the centre' });
  const plan = await planVideoReframe(video, { ...settings, signal, onProgress: event => void event.frame });
  const { result } = drawReframeComparison(preview, video, reframeWindowAt(plan, 1.5), { box: '#ffffff' });
  await seekMedia(video, 0, { signal });
  const ready = await prepareReframeExport({ width: 608, height: 1080, audio: await decodeMediaAudio(file, { signal }) });
  const renderer = createReframeRenderer({ plan, video, context: out, live: ready.live, signal });
  await renderer.render(0, 0); renderer.close();
  // @ts-expect-error framing is a recipe word, not a plan mode
  reframeRecipeSettings({ framing: 1 });
  return `${ready.note} ${result.width} ${ready.carried && ready.audio ? ready.audio.duration : 0}`;
}

export async function perfectLoop(video: HTMLVideoElement, partner: HTMLVideoElement, ctx: CanvasRenderingContext2D, thumbs: ImageData[], signal: AbortSignal): Promise<string> {
  const quick: Loop = findLoop(thumbs.map((data, i) => ({ time: i / 10, data: data.data, width: data.width, height: data.height })), { minSeconds: 1, crossfade: 'auto' });
  const loop = await planVideoLoop(video, { ...loopRecipeSettings({ length: 'short', seam: 'hard cut' }), signal, onProgress: event => void event.progress });
  const at = loopFrameAt(loop, 1.25);
  renderLoopFrame(ctx, { a: video, b: at.b === null ? null : partner, mix: at.mix }, { fit: 'contain' });
  const marks = drawLoopTimeline(ctx, loop, { y: 690, height: 12, time: 1.25, sourceDuration: video.duration });
  const renderer = createLoopRenderer({ loop, video, context: ctx, fps: 30, repeats: 2, signal });
  await renderer.render(0, 0); renderer.close();
  // @ts-expect-error seams are auto, always or never
  findLoop([], { crossfade: 'sometimes' });
  const kept: LoopRunOutput = loopRunOutput(loop);
  // @ts-expect-error a label is short or a sentence, not a length
  describeLoop(kept, { short: 12 });
  return `${describeLoop(loop)} ${describeLoop(kept, { short: true })} ${quick.period} ${marks.seamX} ${renderer.frames}`;
}

// Print Shop paper and screen: a turned line screen on cream paper, and a riso in perfect register.
export function printPaperAndScreen(rgba: Uint8ClampedArray, width: number, height: number) {
  const dot: PrintDot = PRINT_DOTS[2];
  printPixels(rgba, width, height, { look: 'halftone', angle: 15, dot, paper: '#fff8e8' }, rgba);
  const settings = resolvePrint({ look: 'riso', misregister: PRINT_REGISTERS.exact });
  const [cos, sin] = printScreen(settings.angle);
  // @ts-expect-error dots are round, ellipse or line
  resolvePrint({ dot: 'square' });
  return `${settings.misregister ?? 'natural'} ${cos + sin}`;
}

// Timed lyrics: a parsed file goes to the renderer, a track's frame to a live canvas.
const timed = parseLyrics('[00:01.00]Hold on');
export const lyricFrame = createLyricsTrack(timed, { offset: -0.2 }).at(1.2, { beat: true, locked: true, bpm: 120 });
export const lyricVideo = (song: AudioBuffer) => createMusicReactiveRenderer(song, { lyrics: timed, lyricsOffset: 0.2 });
// @ts-expect-error lyrics files are .lrc or .srt
parseLyrics('WEBVTT', { format: 'vtt' });

// A live loop filmed with a finish: `draw` says whether this tick made a frame.
export async function filmLive(recorded: (stream: MediaStream) => void, seconds: number): Promise<number> {
  const live = await createLiveFinisher({ width: 1280, height: 720, render: (ctx, frame) => ctx.fillRect(frame, 0, 1, 1), finish: { print: 'riso' } });
  if (!live) return 0;
  recorded(live.captureStream());
  const made: boolean = await live.draw(seconds);
  live.close();
  return made ? live.frames : live.dropped;
}
