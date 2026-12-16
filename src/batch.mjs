/**
 * One recipe, many pictures: run a single-picture canvas template over a list of files, a few at a time,
 * and save every result with a manifest of run records in one store-only ZIP. Original and dependency-free.
 *
 * A file that fails (wrong type, too large, cannot decode) is reported in its own result and the batch goes
 * on; only cancelling stops it. Results keep the order of `files`, whatever order they finish in.
 */
import { getAgentInputPolicy, getAgentTemplate, validateRecipeValues } from './index.mjs';
import { CANVAS_LAB_AGENTS, canvasLabRecipeSettings, runCanvasLab } from './canvas-lab.mjs';
import { runLocalTool } from './browser-runtime.mjs';
import { createRunRecord, digestInputs } from './run-record.mjs';
import { normalizeProgress } from './progress.mjs';
import { createStoreZip, zipNameProblem } from './zip.mjs';

export { crc32, createStoreZip, storeZipBytes, zipNameProblem, ZIP_LIMITS } from './zip.mjs';
export const BATCH_LIMITS = Object.freeze({ files: 100, concurrency: 4 });
export const BATCH_MANIFEST_VERSION = 1;

const plain = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
const cancelled = () => new DOMException('Cancelled.', 'AbortError');
const LOCAL = new Set(['image-filter', 'image-resize']);

/** Where a template runs in a batch: `{ kind: 'canvas-lab' | 'local', operation }`, or null when it is not made from one picture (a blend, a transition, a multi-picture layout). */
export function batchOperation(templateId) {
  const template = getAgentTemplate(templateId), policy = getAgentInputPolicy(templateId);
  if (!template || template.workspace?.kind !== 'canvas' || !policy || policy.minFiles > 1 || policy.maxFiles < 1) return null;
  if (CANVAS_LAB_AGENTS[templateId]) return ['blend', 'transition', 'bento'].includes(CANVAS_LAB_AGENTS[templateId]) ? null : { kind: 'canvas-lab', operation: CANVAS_LAB_AGENTS[templateId] };
  return LOCAL.has(template.workspace.operation) ? { kind: 'local', operation: template.workspace.operation } : null;
}

/**
 * The template id and engine settings a batch runs with. Accepts `{ templateId, values }` (portable recipe
 * values, checked and mapped like a saved recipe), `{ templateId, settings }` (engine settings, as a workspace
 * holds them, used as given) or a v1 manifest (`{ recipe: { templateId, values } }`).
 */
export function batchRecipe(input) {
  const recipe = plain(input?.recipe) ? input.recipe : input;
  if (!plain(recipe) || typeof recipe.templateId !== 'string') throw new TypeError('Give a recipe { templateId, values } or a v1 manifest.');
  const { templateId } = recipe, found = batchOperation(templateId);
  if (!found) throw new Error(getAgentTemplate(templateId) ? 'This template does not take one picture at a time, so it cannot run as a batch.' : 'Choose a reviewed catalog template.');
  if (recipe.settings !== undefined) {
    if (!plain(recipe.settings)) throw new TypeError('settings must be a plain object.');
    return { templateId, ...found, settings: { ...recipe.settings } };
  }
  const values = recipe.values ?? {};
  if (found.kind === 'canvas-lab') return { templateId, ...found, settings: canvasLabRecipeSettings(templateId, values) };
  const errors = validateRecipeValues(templateId, values);
  if (errors.length) throw new Error(errors.join('\n'));
  const template = getAgentTemplate(templateId);
  return { templateId, ...found, settings: { ...Object.fromEntries(template.fields.map(field => [field.id, field.default])), ...values } };
}

const errorCode = error => error?.code ?? (/too large|exceeds|20 MB|megapixel|million pixels/i.test(error?.message ?? '') ? 'too-large' : /decode|read|signature|PNG, JPEG|type/i.test(error?.message ?? '') ? 'unreadable' : 'failed');
const stem = name => (typeof name === 'string' ? name : '').replace(/\.[^.]*$/, '').replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'picture';

/**
 * Run one recipe over many pictures. `concurrency` (1–4, default 2) pictures are drawn at once; `run`
 * replaces the engine call (`(file, settings, { signal }) => output` with a `blob`), for a host that already
 * owns one. Every result is `{ index, ok, file, output?, record?, filename?, error?, code? }`, passed to
 * `onResult` as it lands. `onProgress` gets progress events (`stage: 'render'`, `frame`/`frames`) plus
 * `done`, `failed` and `active`. Cancelling rejects with an AbortError after the pictures in flight stop.
 */
export async function runRecipeBatch(recipe, files, { concurrency = 2, signal, onProgress, onResult, run, pixels = null, sdkVersion = null, digest = true } = {}) {
  const plan = batchRecipe(recipe);
  if (!Array.isArray(files) || !files.length || files.length > BATCH_LIMITS.files) throw new RangeError(`Choose between 1 and ${BATCH_LIMITS.files} pictures.`);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > BATCH_LIMITS.concurrency) throw new RangeError(`concurrency must be a whole number from 1 to ${BATCH_LIMITS.concurrency}.`);
  if (run !== undefined && typeof run !== 'function') throw new TypeError('run must be a function.');
  if (signal?.aborted) throw cancelled();
  const engine = run ?? ((file, settings, options) => plan.kind === 'canvas-lab'
    ? runCanvasLab(plan.operation, [file], settings, { signal: options.signal, pixels })
    : runLocalTool(plan.operation, [file], settings, options.signal, { pixels }));
  const total = files.length, results = new Array(total), names = new Set();
  let next = 0, done = 0, failed = 0, active = 0;
  const report = index => {
    if (typeof onProgress !== 'function') return;
    const message = `${done} of ${total} pictures${failed ? `, ${failed} could not be made` : ''}.`;
    try { onProgress(Object.freeze({ ...normalizeProgress({ stage: done === total ? 'ready' : 'render', frame: done, frames: total, message }), done, failed, active, ...(index !== undefined ? { index } : {}) })); } catch { /* A host's progress callback never stops the batch. */ }
  };
  // Each output gets its own name, in file order, however the pictures finish.
  const filenameFor = (index, output) => {
    const extension = /\.([a-z0-9]{2,5})$/i.exec(output?.filename ?? '')?.[1]?.toLowerCase() ?? 'png';
    const base = `${String(index + 1).padStart(String(total).length, '0')}-${stem(files[index]?.name)}`;
    let name = `${base}.${extension}`;
    for (let n = 2; names.has(name) || zipNameProblem(name); n++) name = `${base}-${n}.${extension}`;
    names.add(name);
    return name;
  };
  const one = async index => {
    const file = files[index];
    try {
      const [output, inputsDigest] = await Promise.all([
        engine(file, plan.settings, { signal, index }),
        digest ? digestInputs([file], { signal }).catch(() => null) : null,
      ]);
      if (signal?.aborted) throw cancelled();
      if (!output || typeof output.blob?.size !== 'number') throw new Error('The engine returned no picture.');
      const record = createRunRecord({ templateId: plan.templateId, settings: plan.settings, sdkVersion, inputsDigest, output: { width: output.width, height: output.height } });
      return Object.freeze({ index, ok: true, file, output, record, filename: filenameFor(index, output) });
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError') throw signal?.aborted ? cancelled() : error;
      failed++;
      return Object.freeze({ index, ok: false, file, error: error instanceof Error ? error.message : String(error), code: errorCode(error) });
    }
  };
  report();
  let stop = null;
  const worker = async () => {
    while (next < total && !stop) {
      const index = next++;
      active++; report(index);
      try {
        const result = await one(index);
        results[index] = result; done++;
        try { onResult?.(result); } catch { /* A host's result callback never stops the batch. */ }
      } catch (error) { stop ??= error; }
      finally { active--; }
      if (!stop) report(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  if (stop || signal?.aborted) throw signal?.aborted ? cancelled() : stop;
  return Object.freeze({ templateId: plan.templateId, settings: plan.settings, total, made: total - failed, failed, results: Object.freeze(results) });
}

/**
 * Everything a batch made, plus `manifest.json`, in one store-only ZIP Blob. The manifest lists each saved
 * file with its run record, and each picture that could not be made with its reason. Source file names are
 * left out unless `sourceNames: true` (the saved names already carry a short, cleaned form of them).
 */
export async function createBatchZip(batch, { folder = '', sourceNames = false, date, signal } = {}) {
  if (!batch || !Array.isArray(batch.results)) throw new TypeError('Give the result of runRecipeBatch.');
  const prefix = folder ? `${folder.replace(/\/+$/, '')}/` : '';
  if (folder && zipNameProblem(`${prefix}manifest.json`)) throw new TypeError(zipNameProblem(`${prefix}manifest.json`));
  const made = batch.results.filter(result => result?.ok);
  const manifest = {
    kind: 'optimai-batch', version: BATCH_MANIFEST_VERSION, templateId: batch.templateId, total: batch.total, made: made.length, failed: batch.total - made.length,
    files: made.map(result => ({ index: result.index, file: result.filename, ...(sourceNames ? { source: result.file?.name ?? null } : {}), record: result.record })),
    failures: batch.results.filter(result => result && !result.ok).map(result => ({ index: result.index, ...(sourceNames ? { source: result.file?.name ?? null } : {}), code: result.code, error: result.error })),
  };
  const entries = made.map(result => ({ name: prefix + result.filename, data: result.output.blob }));
  entries.push({ name: `${prefix}manifest.json`, data: `${JSON.stringify(manifest, null, 2)}\n` });
  return createStoreZip(entries, { date, signal });
}
