export declare const RUN_RECORD_VERSION: 1;
export declare const RUN_RECORD_LIMITS: Readonly<{ settings: 32768; output: 4096; depth: 8; inputs: 16; bytes: number; history: 100 }>;
type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json };
/** `sha256:<64 hex>` with Web Crypto, otherwise `h64:<16 hex>`. */
export type InputsDigest = `sha256:${string}` | `h64:${string}`;
/** One agent result's provenance. `hash` covers the template, settings, seed, SDK version and inputs digest only. */
export type RunRecord = Readonly<{
  version: 1;
  /** 16 lowercase hex characters, stable across engines and key order. */
  hash: string;
  templateId: string;
  settings: Readonly<Record<string, Json>>;
  seed: number | null;
  sdkVersion: string | null;
  inputsDigest: InputsDigest | null;
  /** Not hashed. */ createdAt?: string;
  /** Not hashed; plain JSON such as `{ width, height, filename }`. */ output?: Readonly<Record<string, Json>>;
}>;
export type RunRecordInput = {
  templateId: string;
  settings?: Record<string, unknown>;
  sdkVersion?: string | null;
  /** Defaults to a whole-number `settings.seed`, else null. */
  seed?: number | null;
  inputsDigest?: InputsDigest | string | null;
  createdAt?: string;
  output?: Record<string, unknown>;
};
/** JSON with sorted keys, finite numbers only and −0 written as 0. */
export function canonicalJson(value: unknown): string;
/** A stable 64-bit hash of a string's UTF-8 bytes (16 hex characters). Not a security hash. */
export function hashText(text: string): string;
/** Audio and video above two windows (128 KB) digest only their type, size, duration and first and last 64 KB. */
export declare const MEDIA_DIGEST_WINDOW: 65536;
/** A clip with its length in seconds, digested by its edges and header even without an audio/video type. */
export type MediaInput = { media: Blob; duration?: number | null };
export type DigestInput = Blob | ArrayBuffer | ArrayBufferView | string | MediaInput;
/** Digest selected inputs in order; only bytes count, never file names. `bounded: false` reads every byte of a clip. */
export function digestInputs(inputs: DigestInput | readonly DigestInput[], options?: { signal?: AbortSignal; subtle?: SubtleCrypto | null; bounded?: boolean }): Promise<InputsDigest>;
export function createRunRecord(input: RunRecordInput): RunRecord;
/** Read a stored or shared record; throws when it is malformed or its hash does not match. */
export function parseRunRecord(value: unknown): RunRecord;
export function verifyRunRecord(value: unknown): boolean;
/** Settings split into portable v1 recipe `values` and engine-only `extra` settings. */
export function runRecipeValues(templateId: string, settings?: Record<string, unknown>): { values: Record<string, string | number>; extra: Record<string, unknown> };
export type RunHistoryEntry<A = unknown> = Readonly<{ record: RunRecord; attachment: A; at: number }>;
export type RunHistory<A = unknown> = {
  /** Newest first. A repeated hash moves to the front; every `evicted` entry's attachment should be released. */
  add(record: RunRecord, attachment?: A): { entry: RunHistoryEntry<A>; added: boolean; evicted: RunHistoryEntry<A>[] };
  /** Keep the newest run even if another arrives within `settleMs`. */
  settle(): void;
  get(hash: string): RunHistoryEntry<A> | null;
  list(): RunHistoryEntry<A>[];
  readonly size: number;
  clear(): RunHistoryEntry<A>[];
  /** Records and times for storage, never attachments unless `attachment` maps one to small JSON. */
  toJSON(options?: { attachment?: (attachment: A, record: RunRecord) => unknown }): SavedRunHistory;
  /** Replace the list with saved runs; changed or malformed records are skipped. Release every `evicted` attachment. */
  fromJSON(value: SavedRunHistory | string, options?: { attachment?: (saved: unknown, record: RunRecord) => A }): { loaded: number; skipped: number; evicted: RunHistoryEntry<A>[] };
};
export declare const RUN_HISTORY_VERSION: 1;
export type SavedRunHistory = { version: 1; runs: { record: RunRecord; at: number; attachment?: unknown }[] };
/** `limit` 1–100 (default 12). With `settleMs`, a run made within that time of the previous one replaces it. */
export function createRunHistory<A = unknown>(options?: { limit?: number; settleMs?: number; now?: () => number }): RunHistory<A>;
/** Web Storage or anything shaped like it (sessionStorage, localStorage, a Map wrapper). */
export type RunStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem?(key: string): void };
/** Default save budget 256K characters (`maxChars` up to 4M); keys up to 200 characters. */
export declare const RUN_STORAGE_LIMITS: Readonly<{ chars: 262144; maxChars: 4194304; key: 200 }>;
/**
 * Save the strip under `key`: oldest runs are trimmed to `maxChars`, a refused write (a full or private storage)
 * halves the list and tries again, and an `attachment` value over 4 KB is left out (`dropped`). Never throws for
 * storage; `error` names the last refusal. An empty history removes the key.
 */
export function saveRunHistory<A>(history: RunHistory<A>, storage: RunStorage, key: string, options?: { attachment?: (attachment: A, record: RunRecord) => unknown; maxChars?: number }): { saved: number; trimmed: number; dropped: number; chars: number; error: string | null };
/**
 * Load a saved strip with every record re-checked. Nothing saved leaves `history` alone; a broken save is removed,
 * and a save from a newer SDK is kept and reported as `error: 'RangeError'`. Release every `evicted` attachment.
 */
export function loadRunHistory<A>(history: RunHistory<A>, storage: RunStorage, key: string, options?: { attachment?: (saved: unknown, record: RunRecord) => A }): { loaded: number; skipped: number; evicted: RunHistoryEntry<A>[]; error: string | null };
export declare const REMIX_LINK_VERSION: 1;
export declare const REMIX_LINK_LIMITS: Readonly<{ chars: 2048; json: 8192 }>;
type Values = Record<string, string | number>;
/** A URL-safe token of at most 2048 characters. Never pictures; free text only with `includeText`. Also takes a manifest. */
export function encodeRecipeLink(recipe: { templateId: string; values?: Values; hash?: string | null } | { recipe: { templateId: string; values?: Values } }, options?: { includeText?: boolean; hash?: string | null; compress?: boolean }): Promise<string>;
/** `values` passed recipe validation; `dropped` names the settings that didn't. */
export type RecipeLink = Readonly<{ version: 1; templateId: string; values: Readonly<Values>; hash: string | null; dropped: readonly string[] }>;
/** Read a remix link, a URL holding `?recipe=`, or the bare token. */
export function decodeRecipeLink(text: string): Promise<RecipeLink>;
