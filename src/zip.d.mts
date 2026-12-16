export declare const ZIP_LIMITS: Readonly<{ entries: 10000; bytes: number; name: 512 }>;
/** One file in a ZIP: a safe relative path (UTF-8) and its bytes. */
export type ZipEntry = { name: string; data: Blob | ArrayBuffer | ArrayBufferView | string };
export type ZipOptions = {
  /** One time for every entry (1980–2107). Default 1980-01-01 00:00, so the same entries give the same bytes. */
  date?: Date;
};
/** CRC-32 (IEEE). Pass the previous result as `crc` to continue over another chunk. */
export declare function crc32(bytes: Uint8Array, crc?: number): number;
/** Null when `name` is a safe relative path inside an archive, otherwise why it is not. */
export declare function zipNameProblem(name: unknown): string | null;
/** A store-only ZIP of in-memory entries, synchronously. Blobs are refused here; use `createStoreZip`. */
export declare function storeZipBytes(entries: readonly { name: string; data: ArrayBuffer | ArrayBufferView | string }[], options?: ZipOptions): Uint8Array;
/** A store-only ZIP Blob (`application/zip`); Blob entries are read one at a time for their checksums. */
export declare function createStoreZip(entries: readonly ZipEntry[], options?: ZipOptions & { signal?: AbortSignal }): Promise<Blob>;
