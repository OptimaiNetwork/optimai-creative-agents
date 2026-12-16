/**
 * Store-only ZIP archives, original and dependency-free; they run in Node and the browser.
 *
 * Entries are stored, not compressed: PNG, JPEG, WebP and video are compressed already, so deflate would
 * spend time for almost nothing. Names are UTF-8 (general-purpose flag 11) and checked so an archive can
 * never write outside the folder it is unpacked into. There is no ZIP64, so the limits are explicit:
 * at most 10,000 entries and 2 GiB in all. Every entry carries one fixed time (1980-01-01 00:00 unless
 * `date` is given), so the same entries always give the same bytes.
 */
export const ZIP_LIMITS = Object.freeze({ entries: 10_000, bytes: 2 ** 31, name: 512 });

const TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; TABLE[n] = c >>> 0; }
/** CRC-32 (IEEE 802.3, as ZIP and PNG use it). Pass the previous result as `crc` to continue over another chunk. */
export function crc32(bytes, crc = 0) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError('crc32 expects a Uint8Array.');
  let c = ~crc >>> 0;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

const encoder = new TextEncoder();
/** Null when `name` is a safe relative path inside the archive, otherwise why it is not. */
export function zipNameProblem(name) {
  if (typeof name !== 'string' || !name) return 'Every ZIP entry needs a name.';
  if (encoder.encode(name).length > ZIP_LIMITS.name) return `ZIP entry names are at most ${ZIP_LIMITS.name} bytes.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(name)) return `"${name}" has a character that some systems cannot use in a file name.`;
  if (name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..' || part !== part.trim() || part.endsWith('.')))
    return `"${name}" must be a relative path without empty, "." or ".." parts.`;
  return null;
}
function dosTime(date) {
  if (date === undefined) return [0, 0x21];
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new TypeError('date must be a valid Date.');
  const year = date.getFullYear();
  if (year < 1980 || year > 2107) throw new RangeError('ZIP dates run from 1980 to 2107.');
  return [(date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()];
}
const bytesOf = data => typeof data === 'string' ? encoder.encode(data)
  : data instanceof ArrayBuffer ? new Uint8Array(data)
  : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
function plan(entries, date) {
  if (!Array.isArray(entries)) throw new TypeError('Give a list of { name, data } entries.');
  if (entries.length > ZIP_LIMITS.entries) throw new RangeError(`A ZIP holds at most ${ZIP_LIMITS.entries} entries here.`);
  const seen = new Set(), [time, day] = dosTime(date);
  let total = 22;
  const files = entries.map(entry => {
    const problem = zipNameProblem(entry?.name);
    if (problem) throw new TypeError(problem);
    const key = entry.name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error(`"${entry.name}" appears twice; every entry needs its own name.`);
    seen.add(key);
    const name = encoder.encode(entry.name), size = typeof entry.data?.size === 'number' && !ArrayBuffer.isView(entry.data) ? entry.data.size : bytesOf(entry.data)?.byteLength;
    if (size === undefined) throw new TypeError(`"${entry.name}": data must be a Blob, ArrayBuffer, typed array or string.`);
    total += 30 + 46 + name.length * 2 + size;
    if (total > ZIP_LIMITS.bytes) throw new RangeError('This ZIP would pass 2 GiB. Save fewer or smaller files at a time.');
    return { name, data: entry.data, size, time, day };
  });
  return files;
}
const header = (signature, length) => { const bytes = new Uint8Array(length), view = new DataView(bytes.buffer); view.setUint32(0, signature, true); return [bytes, view]; };
function local(file, crc) {
  const [bytes, v] = header(0x04034b50, 30 + file.name.length);
  v.setUint16(4, 20, true); v.setUint16(6, 0x800, true); v.setUint16(10, file.time, true); v.setUint16(12, file.day, true);
  v.setUint32(14, crc, true); v.setUint32(18, file.size, true); v.setUint32(22, file.size, true); v.setUint16(26, file.name.length, true);
  bytes.set(file.name, 30);
  return bytes;
}
function tail(files, offsets, crcs, start) {
  const parts = files.map((file, index) => {
    const [bytes, v] = header(0x02014b50, 46 + file.name.length);
    v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x800, true); v.setUint16(12, file.time, true); v.setUint16(14, file.day, true);
    v.setUint32(16, crcs[index], true); v.setUint32(20, file.size, true); v.setUint32(24, file.size, true); v.setUint16(28, file.name.length, true); v.setUint32(42, offsets[index], true);
    bytes.set(file.name, 46);
    return bytes;
  });
  const size = parts.reduce((sum, part) => sum + part.length, 0), [end, v] = header(0x06054b50, 22);
  v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, start, true);
  return [...parts, end];
}
function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0; for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/**
 * A store-only ZIP of in-memory entries, `{ name, data }` with `data` an ArrayBuffer, typed array or string,
 * as one Uint8Array. Synchronous, for build scripts and servers; use `createStoreZip` for Blobs.
 */
export function storeZipBytes(entries, { date } = {}) {
  const files = plan(entries, date), parts = [], offsets = [], crcs = [];
  let offset = 0;
  for (const file of files) {
    const data = bytesOf(file.data);
    if (!data) throw new TypeError('storeZipBytes takes ArrayBuffer, typed array or string data; use createStoreZip for Blobs.');
    const crc = crc32(data), head = local(file, crc);
    offsets.push(offset); crcs.push(crc); parts.push(head, data); offset += head.length + data.length;
  }
  return join([...parts, ...tail(files, offsets, crcs, offset)]);
}

/**
 * A store-only ZIP as a Blob (`application/zip`). Entries may be Blobs (a rendered PNG, say), read one at a
 * time, so only one picture's bytes are held for its checksum; the Blob parts are not copied again.
 */
export async function createStoreZip(entries, { date, signal } = {}) {
  const files = plan(entries, date), parts = [], offsets = [], crcs = [];
  let offset = 0;
  for (const file of files) {
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    const bytes = bytesOf(file.data), data = bytes ?? new Uint8Array(await file.data.arrayBuffer());
    if (data.byteLength !== file.size) throw new Error(`"${new TextDecoder().decode(file.name)}" changed size while it was being saved.`);
    const crc = crc32(data), head = local(file, crc);
    offsets.push(offset); crcs.push(crc); parts.push(head, bytes ?? file.data); offset += head.length + file.size;
  }
  if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
  return new Blob([...parts, ...tail(files, offsets, crcs, offset)], { type: 'application/zip' });
}
