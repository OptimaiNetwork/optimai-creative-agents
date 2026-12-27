/**
 * Timed lyrics for a music video: a strict, bounded `.lrc` / `.srt` reader, a
 * beat-aware timeline and a caption layout. Original, deterministic and
 * dependency-free; parsing, timing and layout run in Node. Nothing is fetched.
 *
 * Files are data only: tags are dropped, never interpreted, and a line that
 * cannot be read stops with its line number instead of being guessed at.
 *
 * Words light up on the beat. A line is on screen from its start with its words
 * dimmed, and each word brightens once, so a line never flickers. Lines start at
 * least a third of a second apart, so text goes on and off at most three times a
 * second (WCAG 2.3.1), however fast the file is.
 */
import { formatHexColor, parseHexColor } from './color.mjs';
import { chooseTitleInk } from './text-placement.mjs';
import { canvasMeasure, fitTitle } from './typeset.mjs';

export const LYRICS_LIMITS = Object.freeze({ bytes: 262_144, cues: 2000, characters: 240, seconds: 21_600, offset: 10, hold: 8 });
/** Seconds between two line starts, or two beat-lit steps: at most three a second. */
const STEP = 1 / 3, FADE = 0.12, DIM = 0.38, LEAST = 1e-6;
const clamp01 = value => Math.min(1, Math.max(0, value));

export class LyricsError extends Error {
  constructor(code, message, line = null) { super(line ? `Line ${line}: ${message}` : message); this.name = 'LyricsError'; this.code = code; this.line = line; }
}
const fail = (code, message, line) => { throw new LyricsError(code, message, line); };

function decode(input) {
  const large = () => fail('too-large', 'Choose a lyrics file smaller than 256 KB.');
  if (typeof input === 'string') return input.length > LYRICS_LIMITS.bytes ? large() : input.replace(/^\ufeff/, '');
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : null;
  if (!bytes) throw new TypeError('Pass the text or bytes of an .lrc or .srt file.');
  if (bytes.length > LYRICS_LIMITS.bytes) large();
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  try { return new TextDecoder(encoding, { fatal: true }).decode(bytes); } catch { return fail('encoding', 'This file is not UTF-8 text. Save it as UTF-8 and add it again.'); }
}
// Control characters and invisible direction overrides never reach the canvas.
const clean = text => text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
/** What lights up one at a time: words, or the whole line in a right-to-left script, whose words cannot be drawn apart. */
const unitsOf = text => RTL.test(text) ? [text] : text.split(/\s+/).filter(Boolean);
const milliseconds = fraction => Number((fraction ?? '').padEnd(3, '0')) / 1000;
const checkTime = (seconds, line) => seconds <= LYRICS_LIMITS.seconds ? seconds : fail('bad-time', 'This time is past the six-hour limit.', line);
const checkText = (text, line) => Array.from(text).length <= LYRICS_LIMITS.characters ? text : fail('too-long', `Keep each lyric line under ${LYRICS_LIMITS.characters} characters.`, line);

const LRC_STAMP = /^\s*\[(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?\]/, WORD_STAMP = /<(\d{1,3}):([0-5]?\d)(?:[.:](\d{1,3}))?>/g;
function parseLrc(lines) {
  const entries = [], meta = { title: '', artist: '' };
  let shift = 0;
  lines.forEach((source, index) => {
    const line = index + 1, starts = [];
    let rest = source, match;
    while ((match = LRC_STAMP.exec(rest))) { starts.push(checkTime(match[1] * 60 + Number(match[2]) + milliseconds(match[3]), line)); rest = rest.slice(match[0].length); }
    if (!starts.length) {
      if (!rest.trim()) return;
      const tag = /^\s*\[([a-z#]{1,12})\s*:(.*)\]\s*$/i.exec(rest);
      if (!tag) fail(/^\s*\[\s*-?\d/.test(rest) ? 'bad-time' : 'untimed', /^\s*\[\s*-?\d/.test(rest) ? 'Write the time as [mm:ss.xx].' : 'This line has no [mm:ss.xx] time.', line);
      const name = tag[1].toLowerCase(), value = clean(tag[2]);
      if (name === 'ti') meta.title = Array.from(value).slice(0, 100).join('');
      if (name === 'ar') meta.artist = Array.from(value).slice(0, 80).join('');
      // A positive LRC offset (ms) shows the words sooner.
      if (name === 'offset') shift = /^[+-]?\d{1,6}$/.test(value) ? -Number(value) / 1000 : fail('bad-time', 'Write the offset in whole milliseconds, such as [offset:+250].', line);
      return;
    }
    // Enhanced LRC: `<mm:ss.xx>` before a word gives that word its own time; one after the last word ends the line.
    const pieces = [];
    let at = null, from = 0;
    for (const stamp of rest.matchAll(WORD_STAMP)) {
      pieces.push([at, rest.slice(from, stamp.index)]);
      at = checkTime(stamp[1] * 60 + Number(stamp[2]) + milliseconds(stamp[3]), line); from = stamp.index + stamp[0].length;
    }
    pieces.push([at, rest.slice(from)]);
    const text = checkText(clean(pieces.map(piece => piece[1]).join('')), line);
    let times = null, close = null;
    if (pieces.length > 1 && text) {
      let last = starts[0];
      const timed = pieces.flatMap(([time, words]) => { last = Math.max(last, time ?? last); return clean(words).split(' ').filter(Boolean).map(() => last - starts[0]); });
      if (timed.length === unitsOf(text).length) times = timed;
      if (!clean(pieces.at(-1)[1])) close = last - starts[0];
    }
    for (const start of starts) entries.push({ start, end: close ? start + close : null, text, times, line });
  });
  return { entries: entries.map(entry => ({ ...entry, start: Math.max(0, entry.start + shift), end: entry.end === null ? null : Math.max(0, entry.end + shift) })), meta };
}

const SRT_TIME = /^\s*(\d{1,2}):([0-5]\d):([0-5]\d)[,.](\d{1,3})\s*-->\s*(\d{1,2}):([0-5]\d):([0-5]\d)[,.](\d{1,3})(?:\s+[XY][12]:.*)?\s*$/;
function parseSrt(lines) {
  const entries = [];
  for (let index = 0; index < lines.length;) {
    if (!lines[index].trim()) { index++; continue; }
    if (/^\s*\d+\s*$/.test(lines[index]) && lines[index + 1]?.includes('-->')) index++;
    const line = index + 1, match = SRT_TIME.exec(lines[index]);
    if (!match) fail(lines[index].includes('-->') ? 'bad-time' : 'untimed', 'Expected a time such as 00:00:12,000 --> 00:00:15,500.', line);
    const read = at => checkTime(match[at] * 3600 + match[at + 1] * 60 + Number(match[at + 2]) + milliseconds(match[at + 3]), line), start = read(1), end = read(5);
    if (end <= start) fail('bad-time', 'This caption ends before it starts.', line);
    const words = [];
    for (index++; index < lines.length && lines[index].trim(); index++) words.push(clean(lines[index].replace(/<\/?(?:i|b|u|s|font)(?:\s[^<>]*)?>|\{\\[^{}]*\}/gi, '')));
    entries.push({ start, end, text: checkText(words.filter(Boolean).join('\n'), line), times: null, line });
  }
  return { entries, meta: { title: '', artist: '' } };
}

/**
 * Read an `.lrc` (with enhanced word times) or `.srt` file from its text or bytes (UTF-8, or UTF-16 with a byte
 * order mark). Returns frozen `{ format, title, artist, cues }`, each cue `{ start, end, text, times }` in seconds,
 * sorted and never overlapping; `times` holds one start per word when the file has them. Lines at the same time
 * (a translation, say) share a cue. An LRC line lasts until the next one, at most eight seconds. Throws a
 * `LyricsError` with a `code` and, where it applies, the `line`.
 */
export function parseLyrics(input, { format } = {}) {
  if (format !== undefined && format !== 'lrc' && format !== 'srt') throw new RangeError('format must be lrc or srt.');
  const text = decode(input);
  if (!text.trim()) fail('empty', 'This lyrics file is empty.');
  const kind = format ?? (/^[^\n]*\d\s*-->/m.test(text) ? 'srt' : /^\s*\[[^\]\n]*:[^\]\n]*\]/m.test(text) ? 'lrc' : fail('unknown-format', 'Choose an .lrc or .srt file with a time for each line.'));
  const { entries, meta } = (kind === 'srt' ? parseSrt : parseLrc)(text.split(/\r\n?|\n/));
  if (entries.length > LYRICS_LIMITS.cues) fail('too-many', `Use at most ${LYRICS_LIMITS.cues} timed lines.`);
  entries.sort((a, b) => a.start - b.start);
  const groups = [];
  for (const entry of entries) {
    const group = groups.at(-1);
    if (group && entry.start - group.start < LEAST) {
      if (!entry.text) continue;
      group.end = group.end === null || entry.end === null ? null : Math.max(group.end, entry.end);
      group.times = group.text ? null : entry.times;
      group.text = checkText(group.text ? `${group.text}\n${entry.text}` : entry.text, entry.line);
    } else groups.push({ ...entry });
  }
  const cues = groups.flatMap(({ start, end, text: words, times }, index) => {
    if (!words) return []; // A bare time clears the line before it.
    const next = groups[index + 1]?.start ?? Infinity, held = Math.max(LYRICS_LIMITS.hold, times ? times.at(-1) + 2 : 0);
    const stop = Math.min(next, end !== null && end > start ? end : start + held);
    return [Object.freeze({ start, end: stop, text: words, times: times && Object.freeze(times.map(time => start + time)) })];
  });
  if (!cues.length) fail('empty', 'This file has times but no words.');
  return Object.freeze({ format: kind, ...meta, cues: Object.freeze(cues) });
}

const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const checkOffset = offset => typeof offset === 'number' && Math.abs(offset) <= LYRICS_LIMITS.offset ? offset : (() => { throw new RangeError(`Nudge the words by at most ${LYRICS_LIMITS.offset} seconds.`); })();
/** One plain sentence or two: how many lines, where they fall, and how many miss a song of `duration` seconds. */
export function describeLyrics(lyrics, { duration, offset = 0 } = {}) {
  checkOffset(offset);
  const { cues } = lyrics, late = duration > 0 ? cues.filter(cue => cue.start + offset >= duration).length : 0;
  const lines = count => `${count} line${count === 1 ? '' : 's'}`;
  const from = Math.max(0, cues[0].start + offset), to = Math.max(from, Math.min(cues.at(-1).end + offset, duration > 0 ? duration : Infinity));
  return `${lines(cues.length)}, ${clock(from)} to ${clock(to)}.${late ? ` ${lines(late)} start${late === 1 ? 's' : ''} after the song ends.` : ''}`;
}

/** Lines on screen: nudged, at least a third of a second long and apart. A line with no room left is skipped. */
function schedule(cues, offset) {
  const shown = [];
  for (const cue of cues) {
    const end = cue.end + offset, start = Math.max(0, cue.start + offset, shown.at(-1)?.end ?? 0);
    if (end - start < LEAST) continue;
    const units = unitsOf(cue.text), pace = Math.min((end - start) * 0.8 / units.length, 0.6);
    shown.push({ cue, start, end: Math.max(end, start + STEP), due: units.map((_, index) => cue.times ? cue.times[index] + offset : start + index * pace) });
  }
  return shown;
}

/**
 * The words on screen at any playback time. `at(seconds, beat)` takes the frame from `createBeatTracker` or
 * `createAnalyserPump().take()` and returns `{ cue, index, words, current, alpha, panel }`, or null when nothing
 * shows. `words` is how lit each word is (0–1). Words light on the beat nearest their turn; without a tempo they
 * keep an even pace, and words timed by the file keep the file's times. Call it in playback order; after a seek
 * the line shows as it would stand by then. `offset` (seconds, ±10) shows every line later, or sooner when negative.
 * With `reducedMotion` a whole line appears at once.
 */
export function createLyricsTrack(lyrics, { offset = 0, reducedMotion = false } = {}) {
  if (!Array.isArray(lyrics?.cues)) throw new TypeError('Pass the lyrics from parseLyrics.');
  const shown = schedule(lyrics.cues, checkOffset(offset));
  let calm = reducedMotion === true, last = NaN, active = -1, lit = [], step = -Infinity;
  const find = time => { let low = 0, high = shown.length - 1, found = -1; while (low <= high) { const middle = (low + high) >> 1; if (shown[middle].start <= time + LEAST) { found = middle; low = middle + 1; } else high = middle - 1; } return found; };
  const light = (count, time) => { if (count <= lit.length) return; while (lit.length < count) lit.push(time); step = time; };
  return {
    get reducedMotion() { return calm; },
    set reducedMotion(value) { calm = value === true; },
    lines: shown.length, skipped: lyrics.cues.length - shown.length,
    at(seconds, beat = null) {
      if (!Number.isFinite(seconds)) throw new RangeError('Pass the playback time in seconds.');
      const time = Math.max(0, seconds), index = find(time), line = shown[index], next = shown[index + 1];
      const on = line && time < line.end - LEAST, seek = !(time >= last && time - last <= 1);
      last = time;
      // The panel behind the words stays through short gaps, so it never blinks between lines.
      const joined = line && next && next.start - line.end <= 1.5;
      const panel = on || joined ? 1 : Math.max(line ? clamp01(1 - (time - line.end) / 0.4) : 0, next ? clamp01(1 - (next.start - time) / 0.4) : 0);
      if (!on) { active = -1; return panel > 0 ? Object.freeze({ cue: null, index: -1, words: Object.freeze([]), current: -1, alpha: 0, panel }) : null; }
      const { due } = line, count = due.length, wanted = moment => { let ready = 0; while (ready < count && due[ready] <= moment + LEAST) ready++; return ready; };
      if (seek || active !== index) {
        lit = []; step = -Infinity;
        if (seek) light(wanted(time), -Infinity);
        active = index;
      }
      if (!calm && lit.length < count) {
        const period = beat?.locked && beat.bpm > 0 ? 60 / beat.bpm : 0, ready = wanted(time);
        if (line.cue.times) { if (ready > lit.length) light(ready, time); }
        else if (time - step >= STEP - LEAST) {
          // On a beat, take the words due up to half a beat ahead; off it, only the first word, or one a whole beat late.
          if (period && beat.beat) light(wanted(time + period / 2), time);
          else if (ready > lit.length && (!period || !lit.length || time - due[lit.length] > period)) light(ready, time);
        }
      }
      const words = Object.freeze(due.map((_, at) => calm ? 1 : at < lit.length ? clamp01((time - lit[at] + 1 / 60) / FADE) : 0));
      const fadeIn = clamp01((time - line.start + 1 / 30) / FADE), fadeOut = next && next.start - line.end < 0.05 ? 1 : clamp01((line.end - time) / FADE);
      return Object.freeze({ cue: line.cue, index, words, current: calm ? -1 : lit.length - 1, alpha: Math.min(fadeIn, fadeOut), panel });
    },
    reset() { last = NaN; active = -1; lit = []; step = -Infinity; },
  };
}

/**
 * Set a caption inside `box` (`{ x, y, width, height }`, pixels), centred: balanced lines at the largest size from
 * `maxSize` down to `minSize` that fits, and an ink that stays readable (`minContrast`, default 4.5) over every
 * color in `surfaces`, with the lightest scrim that needs. Returns the type size, `lines`, the block's `x, y,
 * width, height`, `ink`, `scrim` (or null), `fits`, and `words`: every drawn piece with its left `x`, baseline `y`
 * and `word`, the index of the word it belongs to.
 */
export function layoutCaption(text, { measure, box, maxSize, minSize = 12, surfaces = ['#000000'], prefer = ['#ffffff'], minContrast = 4.5 } = {}) {
  if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) || !(box.width > 0) || !(box.height > 0)) throw new RangeError('box must be { x, y, width, height } with a positive size.');
  if (typeof text !== 'string' || !text.trim()) throw new RangeError('Pass the caption text.');
  const type = fitTitle(text, { measure, width: box.width, height: box.height, maxSize, minSize: Math.min(minSize, maxSize), tracking: 0 });
  const { fontSize, lineHeight, lines, widths } = type, rtl = RTL.test(text), units = unitsOf(text), words = [];
  const top = box.y + (box.height - type.height) / 2, space = measure(' ', fontSize);
  let word = 0, used = 0;
  lines.forEach((line, row) => {
    let x = box.x + (box.width - widths[row]) / 2;
    const y = top + row * lineHeight + (lineHeight + fontSize * 0.72) / 2;
    for (const piece of rtl ? [line] : line.split(' ').filter(Boolean)) {
      const width = rtl ? widths[row] : measure(piece, fontSize);
      words.push({ text: piece, word, x, y, width });
      x += width + space;
      // A word too long for the box is split between lines; its pieces keep one index.
      used += piece.length;
      if (!rtl && used >= units[word].length) { word++; used = 0; }
    }
  });
  const { ink, scrim } = chooseTitleInk(surfaces, { prefer, minContrast, maxOpacity: 0.85 });
  return { lines, words, fontSize, lineHeight, x: box.x + (box.width - type.width) / 2, y: top, width: type.width, height: type.height, ink, scrim, rtl, fits: type.fits };
}

/** Where Sound Canvas sets its words: above the song title and, in a portrait frame, clear of an app's buttons and caption band. */
export function lyricsBox(width, height) {
  const [x, y, w, h] = height > width * 1.2 ? [0.2, 0.42, 0.6, 0.2] : [0.1, 0.5, 0.8, 0.26];
  return { x: width * x, y: height * y, width: width * w, height: height * h };
}
const layouts = new WeakMap();
/**
 * Draw one frame of a track onto a canvas. `pulse` (0–1, flash-limited) swells the word being lit, up to 6%; it
 * never changes brightness. `surfaces` are the colors the words may sit on. Layouts are kept per line and size.
 */
export function drawLyrics(ctx, frame, { width, height, pulse = 0, surfaces = ['#000000'], font = size => `700 ${size}px system-ui, sans-serif` } = {}) {
  if (!frame) return;
  if (!Array.isArray(frame.words) || typeof frame.panel !== 'number') throw new TypeError('Pass a frame from createLyricsTrack().at(seconds).');
  const box = lyricsBox(width, height), size = Math.min(width, height), maxSize = Math.max(8, size * 0.085);
  ctx.save();
  try {
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    let layout = null;
    if (frame.cue) {
      const sizes = layouts.get(frame.cue) ?? new Map(), key = `${width}x${height} ${surfaces.join()} ${font(100)}`;
      layout = sizes.get(key);
      if (!layout) { layout = layoutCaption(frame.cue.text, { measure: canvasMeasure(ctx, font), box, maxSize, minSize: Math.max(6, size * 0.026), surfaces, prefer: ['#f5f7ef'] }); if (sizes.size > 7) sizes.clear(); sizes.set(key, layout); layouts.set(frame.cue, sizes); }
    }
    const scrim = layout ? layout.scrim : chooseTitleInk(surfaces, { prefer: ['#f5f7ef'], minContrast: 4.5, maxOpacity: 0.85 }).scrim;
    if (scrim) {
      // Two lines tall at least, so the band keeps its size from line to line; it fades out above and below.
      const tall = Math.max(layout?.height ?? 0, maxSize * 2.3) + size * 0.03, fade = size * 0.13, top = box.y + (box.height - tall) / 2 - fade, total = tall + fade * 2;
      const [r, g, b] = parseHexColor(formatHexColor(scrim.color)), tone = alpha => `rgba(${r},${g},${b},${+(alpha * scrim.opacity * frame.panel).toFixed(4)})`;
      const band = ctx.createLinearGradient(0, top, 0, top + total);
      band.addColorStop(0, tone(0)); band.addColorStop(fade / total, tone(1)); band.addColorStop(1 - fade / total, tone(1)); band.addColorStop(1, tone(0));
      ctx.fillStyle = band; ctx.fillRect(0, top, width, total);
    }
    if (!layout) return;
    ctx.font = font(layout.fontSize); ctx.fillStyle = layout.ink;
    if (layout.rtl) ctx.direction = 'rtl';
    for (const piece of layout.words) {
      const swell = piece.word === frame.current ? 1 + clamp01(Number(pulse) || 0) * 0.06 : 1;
      ctx.globalAlpha = frame.alpha * (DIM + (1 - DIM) * (frame.words[piece.word] ?? 1));
      if (swell === 1) { ctx.fillText(piece.text, piece.x, piece.y); continue; }
      const x = piece.x + piece.width / 2, y = piece.y - layout.fontSize * 0.36;
      ctx.save();
      try { ctx.translate(x, y); ctx.scale(swell, swell); ctx.fillText(piece.text, -piece.width / 2, layout.fontSize * 0.36); } finally { ctx.restore(); }
    }
  } finally { ctx.restore(); }
}
