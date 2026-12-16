import type { ProgressEvent } from './progress.mjs';
import type { RunRecord } from './run-record.mjs';
import type { GpuPixelProcessor } from './gpu-pixels.mjs';
import type { ZipOptions } from './zip.mjs';
export { crc32, createStoreZip, storeZipBytes, zipNameProblem, ZIP_LIMITS, type ZipEntry, type ZipOptions } from './zip.mjs';

export declare const BATCH_LIMITS: Readonly<{ files: 100; concurrency: 4 }>;
export declare const BATCH_MANIFEST_VERSION: 1;
export type BatchOperation = Readonly<{ kind: 'canvas-lab' | 'local'; operation: string }>;
/** Portable recipe values, engine settings as a workspace holds them, or a v1 manifest. */
export type BatchRecipeInput =
  | { templateId: string; values?: Record<string, string | number> }
  | { templateId: string; settings: Record<string, unknown> }
  | { recipe: { templateId: string; values?: Record<string, string | number> } };
export type BatchPlan = { templateId: string; kind: 'canvas-lab' | 'local'; operation: string; settings: Record<string, unknown> };
/** What an engine call returns; any extra fields (ink, palette, print…) ride along in `output`. */
export type BatchOutput = { blob: Blob; width: number; height: number; filename?: string; [key: string]: unknown };
export type BatchResult<F = File> =
  | Readonly<{ index: number; ok: true; file: F; output: BatchOutput; record: RunRecord; /** Unique, ordered: `03-holiday.png`. */ filename: string }>
  | Readonly<{ index: number; ok: false; file: F; error: string; code: 'too-large' | 'unreadable' | 'failed' | string }>;
export type BatchProgress = ProgressEvent & Readonly<{ done: number; failed: number; active: number; index?: number }>;
export type RecipeBatch<F = File> = Readonly<{ templateId: string; settings: Record<string, unknown>; total: number; made: number; failed: number; results: readonly BatchResult<F>[] }>;
export type RecipeBatchOptions<F = File> = {
  /** Pictures drawn at once, 1–4. Default 2. */
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (event: BatchProgress) => void;
  onResult?: (result: BatchResult<F>) => void;
  /** Replaces the engine call, for a host that already owns one. */
  run?: (file: F, settings: Record<string, unknown>, options: { signal?: AbortSignal; index: number }) => Promise<BatchOutput> | BatchOutput;
  /** A `createGpuPixelProcessor` result for Image Finish and Print Shop. */
  pixels?: GpuPixelProcessor | null;
  sdkVersion?: string | null;
  /** Digest each picture into its run record. Default true. */
  digest?: boolean;
};
/** Where a template runs in a batch, or null when it is not made from one picture. */
export declare function batchOperation(templateId: string): BatchOperation | null;
export declare function batchRecipe(input: BatchRecipeInput): BatchPlan;
/** Run one recipe over many pictures; one bad picture is reported in its result and the batch goes on. */
export declare function runRecipeBatch<F = File>(recipe: BatchRecipeInput, files: readonly F[], options?: RecipeBatchOptions<F>): Promise<RecipeBatch<F>>;
/** Every made picture plus `manifest.json` (run records and failures) in one store-only ZIP Blob. */
export declare function createBatchZip(batch: RecipeBatch<unknown>, options?: ZipOptions & { folder?: string; sourceNames?: boolean; signal?: AbortSignal }): Promise<Blob>;
