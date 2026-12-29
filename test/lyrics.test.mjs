import assert from 'node:assert/strict';
import test from 'node:test';
import { LYRICS_LIMITS, LyricsError, createLyricsTrack, describeLyrics, drawLyrics, layoutCaption, lyricsBox, parseLyrics } from '../src/lyrics.mjs';
import { createMusicReactiveRenderer, renderMusicReactiveFrame } from '../src/music-reactive.mjs';
import { describeAgentOutput, measureFlashes } from '../src/accessibility.mjs';
import { contrastRatio } from '../src/color.mjs';
import { describeSafeZone } from '../src/safe-zone.mjs';

const near = (actual, expected, epsilon = 1e-6) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} differs from ${expected}`);
const spans = lyrics => lyrics.cues.map(({ start, end, text }) => [+start.toFixed(3), +end.toFixed(3), text]);
const refuses = (input, code, line = null) => assert.throws(() => parseLyrics(input), error => error instanceof LyricsError && error.code === code && error.line === line && (!line || error.message.startsWith(`Line ${line}: `)), `${code} at ${line}`);
const LRC = '\ufeff[ti:Night drive]\r\n[ar:Mai]\r\n[by:someone]\r\n\r\n[00:01.00]City lights are calling\r\n[00:03.50][00:09.5]Hold on\r\n[00:05]\r\n[00:06.250]One more mile\r\n';
const measure = (text, size) => Array.from(text).length * size * 0.5;

function recorder() {
  const calls = [], states = [], state = { globalAlpha: 1, font: '', fillStyle: '' };
  const ctx = new Proxy({
    canvas: { width: 1280, height: 720 },
    save() { states.push({ ...state }); }, restore() { Object.assign(state, states.pop()); },
    measureText(text) { return { width: measure(text, Number(/(\d+(?:\.\d+)?)px/.exec(state.font)?.[1] ?? 10)) }; },
    createLinearGradient() { const stops = []; return { stops, addColorStop(at, color) { assert.ok(at >= 0 && at <= 1); stops.push([at, color]); } }; },
    createRadialGradient() { return { addColorStop() {} }; },
    fillText(text, x, y) { assert.ok(Number.isFinite(x) && Number.isFinite(y)); calls.push({ kind: 'text', text, x, y, alpha: state.globalAlpha, ink: state.fillStyle, direction: state.direction }); },
    fillRect(...box) { calls.push({ kind: 'rect', box, fill: state.fillStyle }); },
    scale(value) { calls.push({ kind: 'scale', value }); },
  }, { get: (target, key) => key in target ? target[key] : key in state ? state[key] : () => {}, set(_, key, value) { state[key] = value; return true; } });
  return { ctx, calls, states, texts: () => calls.filter(call => call.kind === 'text') };
}

test('LRC files give sorted cues with repeats, clears, tags and offsets', () => {
  const lyrics = parseLyrics(LRC);
  assert.deepEqual([lyrics.format, lyrics.title, lyrics.artist], ['lrc', 'Night drive', 'Mai']);
  assert.deepEqual(spans(lyrics), [[1, 3.5, 'City lights are calling'], [3.5, 5, 'Hold on'], [6.25, 9.5, 'One more mile'], [9.5, 17.5, 'Hold on']]);
  assert.ok(Object.isFrozen(lyrics) && Object.isFrozen(lyrics.cues) && lyrics.cues.every(Object.isFrozen));
  assert.equal(parseLyrics('[offset:+500]\n[00:02.00]Sooner').cues[0].start, 1.5, 'a positive LRC offset shows words sooner');
  assert.equal(parseLyrics('[00:00.20]Early\n[offset:900]').cues[0].start, 0);
  assert.deepEqual(spans(parseLyrics('[00:01]Xin chào\n[00:01]Hello\n[00:03]Next')), [[1, 3, 'Xin chào\nHello'], [3, 11, 'Next']], 'a translation shares its line');
});

test('enhanced LRC keeps the time of every word, also for a repeated line', () => {
  const [first, second] = parseLyrics('[00:10.00][00:20.00]<00:10.00>Drive <00:10.40>all night <00:11.20>long<00:12.00>').cues;
  assert.equal(first.text, 'Drive all night long');
  assert.deepEqual([...first.times], [10, 10.4, 10.4, 11.2]); near(first.end, 12);
  second.times.forEach((time, index) => near(time, first.times[index] + 10)); near(second.end, 22);
});

test('SRT files keep line breaks, drop styling tags and never overlap', () => {
  const lyrics = parseLyrics('1\n00:00:01,000 --> 00:00:04,000\n<i>City lights</i>\n{\\an8}I <3 you\n\n2\n00:00:03,500 --> 00:00:05.000 X1:0 X2:9 Y1:0 Y2:9\n<font color="red">Hold on</font>\n\n\n00:00:06,000 --> 00:00:07,000\n\n');
  assert.equal(lyrics.format, 'srt');
  assert.deepEqual(spans(lyrics), [[1, 3.5, 'City lights\nI <3 you'], [3.5, 5, 'Hold on']]);
});

test('files are read strictly: every refusal has a code and names its line', () => {
  refuses('', 'empty'); refuses(' \n', 'empty'); refuses('[00:01]\n[00:02]', 'empty');
  refuses('Just some words', 'unknown-format');
  refuses('[00:01]Fine\nNo time here', 'untimed', 2); refuses('[00:01]Fine\n[Chorus]', 'untimed', 2);
  refuses('[ti:x]\n[00:75.00]Bad seconds', 'bad-time', 2); refuses('[offset:soon]\n[00:01]a', 'bad-time', 1); refuses('[999:00]Far', 'bad-time', 1);
  refuses('1\n00:00:04,000 --> 00:00:03,000\nBackwards', 'bad-time', 2); refuses('00:00:01,000 --> soon\nx', 'bad-time', 1);
  refuses('1\n00:00:01,000 --> 00:00:02,000\nA\n\nStray text', 'untimed', 5);
  refuses(`[00:01]${'a'.repeat(241)}`, 'too-long', 1);
  refuses(Array.from({ length: LYRICS_LIMITS.cues + 1 }, (_, i) => `[${Math.floor(i / 60)}:${i % 60}]a`).join('\n'), 'too-many');
  refuses('a'.repeat(LYRICS_LIMITS.bytes + 1), 'too-large'); refuses(new Uint8Array(LYRICS_LIMITS.bytes + 1), 'too-large');
  assert.throws(() => parseLyrics(null), TypeError); assert.throws(() => parseLyrics(LRC, { format: 'vtt' }), RangeError);
});

test('bytes are read as UTF-8 or marked UTF-16, and hidden control characters never reach the canvas', () => {
  const text = '[00:01.00]Đêm nay\u202e đi\u0007'; // Direction override and bell.
  assert.equal(parseLyrics(new TextEncoder().encode(text)).cues[0].text, 'Đêm nay đi');
  assert.equal(parseLyrics(new TextEncoder().encode(text).buffer).cues[0].text, 'Đêm nay đi');
  const wide = new Uint8Array(2 + text.length * 2); wide.set([0xff, 0xfe]);
  Array.from(text).forEach((character, index) => new DataView(wide.buffer).setUint16(2 + index * 2, character.charCodeAt(0), true));
  assert.equal(parseLyrics(wide).cues[0].text, 'Đêm nay đi');
  refuses(new Uint8Array([0x5b, 0x30, 0x30, 0x3a, 0x30, 0x31, 0x5d, 0xe9, 0x20]), 'encoding');
});

test('hostile files are refused or read quickly', () => {
  const started = performance.now();
  for (const text of ['['.repeat(200_000), '<'.repeat(200_000), `[00:01]${'<00:01'.repeat(30_000)}`, `1\n00:00:01,000 --> 00:00:02,000\n${'<i '.repeat(60_000)}`, `[a:${' '.repeat(200_000)}`, '[00:01]'.repeat(30_000), `[00:01]a${' '.repeat(200_000)}b`]) {
    try { parseLyrics(text); } catch (error) { assert.ok(error instanceof LyricsError, String(error)); }
  }
  assert.ok(performance.now() - started < 3000, `took ${performance.now() - started} ms`);
});

/** Beat frames at `bpm` for a clock ticking at `fps`. */
const beats = (bpm, fps) => index => { const period = 60 / bpm, time = index / fps; return { locked: true, bpm, beat: Math.floor(time / period + 1e-9) !== Math.floor((index - 1) / fps / period + 1e-9) }; };

test('words light on the beat, once each, and the whole line is lit before it goes', () => {
  const lyrics = parseLyrics('[00:02.10]One two three four\n[00:06.00]Next line'), track = createLyricsTrack(lyrics), beat = beats(120, 60), lit = new Map();
  let before = [0, 0, 0, 0], end = null;
  for (let index = 0; index < 360; index++) {
    const frame = track.at(index / 60, beat(index));
    if (frame?.index !== 0) continue;
    frame.words.forEach((value, word) => { assert.ok(value >= before[word], 'a word never dims again'); if (value > 0 && !lit.has(word)) lit.set(word, index / 60); });
    before = frame.words; end = frame;
  }
  assert.deepEqual([...lit.keys()], [0, 1, 2, 3]);
  near(lit.get(0), 2.1, .02);
  for (const word of [1, 2, 3]) near(lit.get(word) * 2, Math.round(lit.get(word) * 2), 1e-6);
  assert.deepEqual([...end.words], [1, 1, 1, 1]);
});

test('without a tempo words keep an even pace, and times in the file win over the beat', () => {
  const plain = createLyricsTrack(parseLyrics('[00:01]a b c d\n[00:05]z')), count = frame => frame.words.filter(value => value > 0).length, seen = [];
  for (let index = 0; index < 300; index++) { const frame = plain.at(index / 60); if (frame?.index === 0) seen.push(count(frame)); }
  assert.deepEqual([...new Set(seen)], [1, 2, 3, 4]);
  const timed = createLyricsTrack(parseLyrics('[00:01]<00:01.00>a <00:01.10>b <00:03.00>c\n[00:05]z')), beat = beats(120, 60), at = {};
  for (let index = 0; index < 300; index++) { const frame = timed.at(index / 60, beat(index)); if (frame?.index === 0) at[index] = count(frame); }
  assert.deepEqual([at[60], at[65], at[66], at[179], at[180]], [1, 1, 2, 2, 3]);
});

test('a seek shows the line as it stands, a replay matches, and calm motion shows whole lines', () => {
  const lyrics = parseLyrics('[00:01]a b c d\n[00:05]z y'), track = createLyricsTrack(lyrics);
  assert.deepEqual([...track.at(2).words], [1, 1, 0, 0]);
  assert.equal(track.at(5.05).index, 1); assert.deepEqual([...track.at(1.7).words], [1, 1, 0, 0]);
  const run = () => Array.from({ length: 200 }, (_, index) => track.at(index / 30, beats(100, 30)(index)));
  assert.deepEqual(run(), run());
  const calm = createLyricsTrack(lyrics, { reducedMotion: true }), first = calm.at(1.2);
  assert.deepEqual([[...first.words], first.current], [[1, 1, 1, 1], -1]);
  track.reducedMotion = true; assert.deepEqual([...track.at(1.2).words], [1, 1, 1, 1]);
  assert.throws(() => track.at(NaN), RangeError); assert.throws(() => createLyricsTrack({}), TypeError);
});

test('the nudge moves every line, and a description counts lines past the end of the song', () => {
  const lyrics = parseLyrics('[00:01]a\n[00:04]b\n[01:10]c');
  assert.equal(createLyricsTrack(lyrics, { offset: 1.5 }).at(1.2)?.cue ?? null, null); assert.equal(createLyricsTrack(lyrics, { offset: 1.5 }).at(2.6).cue.text, 'a');
  assert.equal(createLyricsTrack(lyrics, { offset: -1 }).at(0).cue.text, 'a');
  assert.equal(describeLyrics(lyrics), '3 lines, 0:01 to 1:18.');
  assert.equal(describeLyrics(lyrics, { duration: 60 }), '3 lines, 0:01 to 1:00. 1 line starts after the song ends.');
  for (const offset of [11, -11, NaN, '1']) assert.throws(() => createLyricsTrack(lyrics, { offset }), RangeError);
});

test('however fast the file or the song, text flashes at most three times a second', () => {
  const file = Array.from({ length: 200 }, (_, i) => `[00:${(i * .1).toFixed(2).padStart(5, '0')}]${i % 2 ? '' : 'flash now'}`).join('\n');
  for (const text of [file, file.replaceAll(/^(\[.*?\])$/gm, '$1x')]) {
    const track = createLyricsTrack(parseLyrics(text)), beat = beats(180, 60), samples = [];
    for (let index = 0; index < 1200; index++) {
      const frame = track.at(index / 60, beat(index)), lit = frame?.words.length ? frame.words.reduce((sum, value) => sum + .38 + .62 * value, 0) / frame.words.length * frame.alpha : 0;
      samples.push({ time: index / 60 * 1000, luminance: lit });
    }
    assert.ok(track.skipped > 0, 'lines with no room are skipped');
    const starts = new Set(); let last = -Infinity, index = -1;
    const again = createLyricsTrack(parseLyrics(text));
    for (let i = 0; i < 1200; i++) { const frame = again.at(i / 60, beat(i)); if (frame?.cue && frame.index !== index) { index = frame.index; assert.ok(i / 60 - last > 1 / 3 - 1 / 59, 'lines start a third of a second apart'); last = i / 60; starts.add(index); } }
    assert.ok(starts.size > 20);
    assert.equal(measureFlashes(samples).safe, true, JSON.stringify(measureFlashes(samples)));
  }
});

test('a caption is balanced, inside its box and readable over every surface', () => {
  for (const [width, height] of [[1280, 720], [720, 1280], [720, 720]]) for (const text of ['Hi', 'City lights are calling me home tonight', 'word '.repeat(48).trim(), 'Supercalifragilisticexpialidocious'.repeat(4), 'Xin chào\nHello there', '夜のドライブに行こう']) {
    const box = lyricsBox(width, height), size = Math.min(width, height), layout = layoutCaption(text, { measure, box, maxSize: size * .085, minSize: size * .026, surfaces: ['#06090e', '#d8f783'], prefer: ['#f5f7ef'] });
    assert.equal(layout.fits, true, text.slice(0, 20));
    for (const piece of layout.words) assert.ok(piece.x >= box.x - .01 && piece.x + piece.width <= box.x + box.width + .01 && piece.y <= box.y + box.height && piece.y - layout.fontSize * .72 >= box.y, `${text.slice(0, 20)} stays in the box`);
    assert.equal(new Set(layout.words.map(piece => piece.word)).size, text.split(/\s+/).length, 'every word is drawn, split or not');
    assert.equal(layout.words.map(piece => piece.text).join(''), text.replace(/\s/g, ''));
    const seen = value => { const tone = parseInt(value, 16); return Math.round(tone * (1 - layout.scrim.opacity)).toString(16).padStart(2, '0'); };
    assert.ok(contrastRatio(layout.ink, `#${seen('d8')}${seen('f7')}${seen('83')}`) >= 4.5);
  }
  const box = lyricsBox(720, 1280);
  assert.match(describeSafeZone('vertical', [{ x: box.x / 720, y: box.y / 1280, width: box.width / 720, height: box.height / 1280 }], { frame: { width: 720, height: 1280 }, subject: 'The words' }), /stays clear/);
  assert.equal(layoutCaption('white on black', { measure, box, maxSize: 40 }).scrim, null);
  assert.throws(() => layoutCaption('x', { measure, box: { x: 0, y: 0, width: 0, height: 9 }, maxSize: 9 }), RangeError); assert.throws(() => layoutCaption(' ', { measure, box, maxSize: 9 }), RangeError);
});

test('right-to-left lines are drawn whole, so the browser keeps their word order', () => {
  const { ctx, texts } = recorder(), track = createLyricsTrack(parseLyrics('[00:01]مرحبا يا صديقي'));
  drawLyrics(ctx, track.at(1.5), { width: 1280, height: 720 });
  assert.deepEqual(texts().map(call => [call.text, call.direction]), [['مرحبا يا صديقي', 'rtl']]);
});

test('the renderer draws words over any look, swells only the current word and restores the canvas', () => {
  const track = createLyricsTrack(parseLyrics('[00:01]City lights')), frame = track.at(1.5), base = { width: 1280, height: 720, time: 1.5, energy: .4, bass: .5, treble: .2, look: 'spectrum', intensity: .8 };
  const draw = options => { const harness = recorder(); renderMusicReactiveFrame(harness.ctx, { ...base, ...options }); assert.equal(harness.states.length, 0); return harness; };
  assert.equal(JSON.stringify(draw({ lyrics: null }).calls), JSON.stringify(draw({}).calls), 'no lyrics, no change');
  const still = draw({ lyrics: frame }), beat = draw({ lyrics: frame, pulse: 1 }), calm = draw({ lyrics: frame, pulse: 1, reducedMotion: true });
  assert.deepEqual(still.texts().map(call => call.text), ['City', 'lights']);
  assert.deepEqual(beat.calls.filter(call => call.kind === 'scale'), [{ kind: 'scale', value: 1.06 }]);
  assert.deepEqual(beat.texts().map(call => [call.alpha, call.ink]), still.texts().map(call => [call.alpha, call.ink]), 'a pulse never changes brightness');
  assert.equal(calm.calls.filter(call => call.kind === 'scale').length, 0);
  assert.throws(() => renderMusicReactiveFrame(recorder().ctx, { ...base, lyrics: { cue: null } }), TypeError);
});

test('every exported frame inside a line has its words, on the song’s own beats, and restarting repeats it', () => {
  const rate = 24000, channel = new Float32Array(rate * 8);
  for (let i = 0; i < channel.length; i++) { const t = i / rate; channel[i] = .7 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-(t % .5) * 12); }
  const lyrics = parseLyrics('[00:05.10]Hold on to me now\n[00:07.60]'), renderer = createMusicReactiveRenderer({ sampleRate: rate, channels: [channel] }, { fps: 30, look: 'aurora', lyrics });
  const run = () => Array.from({ length: renderer.frames }, (_, index) => { const { ctx, texts } = recorder(); renderer.draw(ctx, index); return texts(); }), frames = run();
  frames.forEach((texts, index) => assert.equal(texts.length, index / 30 >= 5.1 && index / 30 < 7.6 ? 5 : 0, `frame ${index}`));
  // After the first word, each one brightens within a frame or two of a kick.
  for (const word of [1, 2, 3, 4]) { const at = frames.findIndex(texts => texts[word]?.alpha > .39) / 30, off = Math.abs(at * 2 - Math.round(at * 2)) / 2; assert.ok(off < .07, `word ${word} lights ${off.toFixed(3)} s from a beat`); }
  assert.deepEqual(run(), frames);
  const later = createMusicReactiveRenderer({ sampleRate: rate, channels: [channel] }, { lyrics, lyricsOffset: 1 }), { ctx, texts } = recorder();
  later.draw(ctx, 160); assert.equal(texts().length, 0);
});

test('drawn in two passes, a song keeps its beats, its word timing and its flash limit; words stay readable on white', () => {
  const rate = 24000, channel = new Float32Array(rate * 4);
  for (let i = 0; i < channel.length; i++) { const t = i / rate; channel[i] = .7 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-(t % .5) * 12); }
  const lyrics = parseLyrics('[00:00.50]Hold on to me now\n[00:03.00]Drive\n[00:03.80]'), song = { sampleRate: rate, channels: [channel] };
  const whole = createMusicReactiveRenderer(song, { look: 'spectrum', title: 'Night', lyrics }), split = createMusicReactiveRenderer(song, { look: 'spectrum', title: 'Night', lyrics }), shown = [];
  for (let index = 0; index < whole.frames; index++) {
    const one = recorder(), picture = recorder(), words = recorder();
    whole.draw(one.ctx, index); split.draw(picture.ctx, index, { layer: 'picture' }); split.draw(words.ctx, index, { layer: 'words' });
    assert.equal(picture.texts().length, 0);
    assert.deepEqual(words.texts(), one.texts(), `frame ${index}`);
    assert.deepEqual(words.calls.filter(call => call.kind === 'scale'), one.calls.filter(call => call.kind === 'scale'));
    shown.push(words.texts().slice(1).reduce((sum, call) => sum + call.alpha, 0) / 5);
    const at = index / 30, panel = words.calls.filter(call => call.kind === 'rect').at(-1)?.fill?.stops;
    if (at > .7 && at < 2.8) { const alpha = Number(/,([\d.]+)\)$/.exec(panel[1][1])[1]), grey = Math.round(255 * (1 - alpha)); assert.ok(contrastRatio([245, 247, 239], [grey, grey, grey]) >= 4.4, `readable on white at ${at}`); }
  }
  assert.equal(measureFlashes(shown, { fps: 30 }).safe, true);
});

test('alt text says when a video shows its lyrics', () => {
  assert.match(describeAgentOutput('music-reactive', { look: 'orbital', lyrics: true }, { media: 'video' }), /timed lyrics on screen\.$/);
  assert.doesNotMatch(describeAgentOutput('music-reactive', { look: 'orbital' }, { media: 'video' }), /lyrics/);
});
