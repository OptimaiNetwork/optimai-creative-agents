import assert from 'node:assert/strict';
import test from 'node:test';
import { MUSIC_REACTIVE_LIMITS, MUSIC_REACTIVE_LOOKS, createMusicReactiveRenderer, extractMusicReactiveFeatures, smoothMusicReactiveFeatures, renderMusicReactiveFrame } from '../src/music-reactive.mjs';
import { createOfflineAnalyser } from '../src/offline-analyser.mjs';
import { createAnalyserPump, createBeatTracker } from '../src/beat-tracker.mjs';

const silent = () => ({ energy: 0, bass: 0, treble: 0, bands: Array(48).fill(0) });
const full = () => ({ energy: 1, bass: 1, treble: 1, bands: Array(48).fill(1) });
const near = (actual, expected, epsilon = 1e-10) => assert.ok(Math.abs(actual - expected) < epsilon, `${actual} differs from ${expected}`);

function contextHarness({ throwOnStroke = false } = {}) {
  const trace = [], state = { depth: 0, restored: 0 };
  const append = (method, args) => {
    for (const value of args) if (typeof value === 'number') assert.ok(Number.isFinite(value), `${method} supplied a non-finite coordinate.`);
    trace.push([method, ...args]);
  };
  const ctx = new Proxy({
    save() { state.depth++; append('save', []); },
    restore() { state.depth--; state.restored++; append('restore', []); },
    measureText(text) { append('measureText', [text]); return { width: Array.from(text).length * 16 }; },
    createLinearGradient(...args) { append('linearGradient', args); return { addColorStop(...stop) { append('colorStop', stop); } }; },
    createRadialGradient(...args) { append('radialGradient', args); return { addColorStop(...stop) { append('colorStop', stop); } }; },
  }, {
    set(target, key, value) { append(`set:${String(key)}`, [typeof value === 'object' ? 'gradient' : value]); target[key] = value; return true; },
    get(target, key) {
      if (key in target) return target[key];
      return (...args) => { append(String(key), args); if (key === 'stroke' && throwOnStroke) throw new Error('drawing failed'); };
    },
  });
  return { ctx, trace, state };
}
const frame = (look = 'orbital') => ({ width: 1280, height: 720, time: 14.5, energy: .47, bass: .61, treble: .23, look, intensity: .8, title: 'Where the light goes', artist: 'Your next release' });

test('public looks are distinct, deeply frozen, and package export resolves to the portable runtime', async () => {
  assert.equal(MUSIC_REACTIVE_LOOKS.length, 4);
  assert.equal(new Set(MUSIC_REACTIVE_LOOKS.map(look => look.id)).size, 4);
  assert.ok(Object.isFrozen(MUSIC_REACTIVE_LOOKS) && MUSIC_REACTIVE_LOOKS.every(Object.isFrozen));
  assert.ok(Object.isFrozen(MUSIC_REACTIVE_LIMITS));
  for (const look of MUSIC_REACTIVE_LOOKS) assert.ok(look.title && look.description);
  const exported = await import('@optimai/creative-agents/music-reactive');
  assert.equal(exported.renderMusicReactiveFrame, renderMusicReactiveFrame);
});

test('frequency extraction maps real FFT frequencies, separates low / high tones and excludes DC', () => {
  const bytes = new Uint8Array(512);
  bytes[3] = 255; // 140.625 Hz with 48 kHz / 1024 FFT.
  let features = extractMusicReactiveFeatures(bytes, { sampleRate: 48000, fftSize: 1024 });
  near(features.bass, .2); near(features.treble, 0);
  assert.ok(features.energy > 0 && features.energy < features.bass);
  assert.equal(features.bands.length, 48);
  assert.ok(features.bands.some(value => value > 0));
  bytes.fill(0); bytes[64] = 255; // 3,000 Hz.
  features = extractMusicReactiveFeatures(bytes, { sampleRate: 48000, fftSize: 1024 });
  near(features.bass, 0); assert.ok(features.treble > 0);
  bytes.fill(0); bytes[0] = 255; bytes[400] = 255; // DC and inaudible-to-this-display high range.
  assert.deepEqual(extractMusicReactiveFeatures(bytes, { sampleRate: 48000, fftSize: 1024 }), silent());
});

test('shortened buffers retain actual bin frequencies and sample-rate changes move the signal into the proper band', () => {
  const bytes = new Uint8Array(100); bytes[10] = 255;
  const high = extractMusicReactiveFeatures(bytes, { sampleRate: 48000, fftSize: 1024 });
  const low = extractMusicReactiveFeatures(bytes, { sampleRate: 8000, fftSize: 1024 });
  near(high.bass, 0); assert.ok(low.bass > 0);
  const large = new Uint8Array(65536).fill(255);
  const valid = new Uint8Array(1024).fill(255);
  assert.deepEqual(extractMusicReactiveFeatures(large), extractMusicReactiveFeatures(valid), 'Excess frequency bytes beyond FFT bin count must not be processed.');
});

test('audio features are normalized, silence is exact, inputs are untouched and invalid analysis configuration is rejected', () => {
  assert.deepEqual(extractMusicReactiveFeatures(new Uint8Array()), silent());
  assert.deepEqual(extractMusicReactiveFeatures(new Uint8Array(1024)), silent());
  const data = new Uint8Array(1024).fill(255), copy = data.slice();
  const features = extractMusicReactiveFeatures(data);
  assert.deepEqual(features, full()); assert.deepEqual(data, copy);
  for (const input of [[], new Float32Array(1024), 'remote audio']) assert.throws(() => extractMusicReactiveFeatures(input), /Uint8Array/);
  for (const fftSize of [0, 31, 1000, 65536, Infinity]) assert.throws(() => extractMusicReactiveFeatures(data, { fftSize }), /FFT/);
  for (const sampleRate of [0, 7999, 192001, NaN]) assert.throws(() => extractMusicReactiveFeatures(data, { sampleRate }), /sample rate/);
});

test('temporal smoothing has equal results at 30 / 60 fps and slower release than attack', () => {
  const advance = (target, fps) => {
    let value = silent();
    for (let step = 0; step < fps; step++) value = smoothMusicReactiveFeatures(value, target, 1000 / fps);
    return value;
  };
  const a = advance(full(), 30), b = advance(full(), 60);
  near(a.energy, b.energy); a.bands.forEach((value, index) => near(value, b.bands[index]));
  const attack = smoothMusicReactiveFeatures(silent(), full(), 80);
  const release = smoothMusicReactiveFeatures(full(), silent(), 80);
  near(attack.energy, 1 - Math.exp(-1));
  assert.ok(release.energy > 1 - attack.energy, 'Release should soften abrupt decay.');
});

test('smoothing resets after seeks, rejects invalid scalars by bounding and never mutates caller state', () => {
  const before = full(), next = silent(), snapshot = structuredClone(before);
  assert.deepEqual(smoothMusicReactiveFeatures(null, next, 16), silent());
  assert.deepEqual(smoothMusicReactiveFeatures(before, next, -1), full());
  assert.deepEqual(before, snapshot);
  const invalid = { energy: NaN, bass: 25, treble: -2, bands: [Infinity, -1, 100] };
  const clean = smoothMusicReactiveFeatures(null, invalid, Infinity);
  assert.deepEqual([clean.energy, clean.bass, clean.treble, ...clean.bands.slice(0, 3)], [0, 1, 0, 0, 0, 1]);
  for (const value of Object.values(smoothMusicReactiveFeatures(full(), silent(), 60_000)).flat()) assert.ok(value >= 0 && value <= 1);
});

test('all four looks produce distinct deterministic, finite drawing commands within a fixed mobile-friendly work budget', () => {
  const signatures = new Set();
  for (const look of MUSIC_REACTIVE_LOOKS) {
    const a = contextHarness(), b = contextHarness();
    renderMusicReactiveFrame(a.ctx, frame(look.id)); renderMusicReactiveFrame(b.ctx, frame(look.id));
    assert.deepEqual(a.trace, b.trace, `${look.id} should be deterministic at the same audio time.`);
    assert.equal(a.state.depth, 0); assert.ok(a.trace.length < 4000, `${look.id} should bound per-frame work.`);
    assert.ok(a.trace.some(call => call[0] === 'stroke'));
    assert.ok(a.trace.some(call => call[0] === 'fillText' && call[1] === frame().title));
    signatures.add(JSON.stringify(a.trace));
  }
  assert.equal(signatures.size, 4);
});

test('each look responds to audio signals, time changes motion and reduced motion is an invariant cover frame', () => {
  for (const look of MUSIC_REACTIVE_LOOKS) {
    const a = contextHarness(), b = contextHarness(), later = contextHarness();
    renderMusicReactiveFrame(a.ctx, { ...frame(look.id), ...silent() });
    renderMusicReactiveFrame(b.ctx, { ...frame(look.id), ...full() });
    assert.notDeepEqual(a.trace, b.trace);
    renderMusicReactiveFrame(later.ctx, { ...frame(look.id), time: 150 });
    if (look.id !== 'spectrum') assert.notDeepEqual(later.trace, a.trace);
    const stillA = contextHarness(), stillB = contextHarness();
    renderMusicReactiveFrame(stillA.ctx, { ...frame(look.id), ...silent(), reducedMotion: true });
    renderMusicReactiveFrame(stillB.ctx, { ...frame(look.id), ...full(), time: 999, reducedMotion: true });
    assert.deepEqual(stillA.trace, stillB.trace, 'Reduced motion should suppress both time motion and audio-driven geometry.');
  }
});

test('a beat pulse swells geometry without touching colour, and reduced motion ignores it', () => {
  const colours = trace => trace.filter(call => /^(set:(fillStyle|strokeStyle|globalAlpha)|colorStop)$/.test(call[0]));
  for (const look of MUSIC_REACTIVE_LOOKS) {
    const none = contextHarness(), zero = contextHarness(), beat = contextHarness();
    renderMusicReactiveFrame(none.ctx, { ...frame(look.id), bands: full().bands });
    renderMusicReactiveFrame(zero.ctx, { ...frame(look.id), bands: full().bands, pulse: 0 });
    renderMusicReactiveFrame(beat.ctx, { ...frame(look.id), bands: full().bands, pulse: 1 });
    assert.deepEqual(zero.trace, none.trace, `${look.id}: pulse 0 is the previous frame exactly.`);
    assert.notDeepEqual(beat.trace, none.trace, `${look.id} responds to the beat.`);
    assert.deepEqual(colours(beat.trace), colours(none.trace), `${look.id}: a pulse never changes colour or brightness.`);
    const stillA = contextHarness(), stillB = contextHarness();
    renderMusicReactiveFrame(stillA.ctx, { ...frame(look.id), reducedMotion: true });
    renderMusicReactiveFrame(stillB.ctx, { ...frame(look.id), pulse: 1, reducedMotion: true });
    assert.deepEqual(stillA.trace, stillB.trace);
  }
  const hostile = contextHarness(), plain = contextHarness();
  renderMusicReactiveFrame(hostile.ctx, { ...frame(), pulse: NaN });
  renderMusicReactiveFrame(plain.ctx, frame());
  assert.deepEqual(hostile.trace, plain.trace);
});

test('rendering handles hostile values, long Unicode titles, portrait layouts and restoration on failure', () => {
  const normal = contextHarness(), invalid = contextHarness();
  renderMusicReactiveFrame(normal.ctx, { ...frame(), time: 0, energy: 0, bass: 1, treble: 0 });
  renderMusicReactiveFrame(invalid.ctx, { ...frame('unknown'), time: Infinity, energy: NaN, bass: 99, treble: -1 });
  assert.deepEqual(normal.trace, invalid.trace);
  const portrait = contextHarness();
  renderMusicReactiveFrame(portrait.ctx, { ...frame('aurora'), width: 720, height: 1280, title: '\n🎵東京'.repeat(80), artist: '<script>remote text</script>' });
  assert.ok(portrait.trace.some(call => call[0] === 'fillText' && call[1] === '<script>remote text</script>'));
  assert.ok(portrait.trace.filter(call => call[0] === 'fillText').every(call => !call[1].includes('\n') && Array.from(call[1]).length <= 121));
  for (const dimensions of [[0, 720], [1280, 0], [1.5, 2], [5000, 1], [4096, 4096], [NaN, 2]]) {
    assert.throws(() => renderMusicReactiveFrame(normal.ctx, { ...frame(), width: dimensions[0], height: dimensions[1] }), /dimensions/);
  }
  assert.throws(() => renderMusicReactiveFrame(null, frame()), /Canvas/);
  const failed = contextHarness({ throwOnStroke: true });
  assert.throws(() => renderMusicReactiveFrame(failed.ctx, frame()), /drawing failed/);
  assert.equal(failed.state.depth, 0); assert.equal(failed.state.restored, 2, 'Both the orbit transform and caller state need restoration.');
});

test('a decoded song renders frame by frame exactly as the live preview pipeline would', () => {
  const rate = 48000, seconds = 6, channel = new Float32Array(rate * seconds);
  // Kick-like bass bursts every half second over a quiet 3 kHz shimmer.
  for (let i = 0; i < channel.length; i++) { const t = i / rate, beat = t % .5; channel[i] = .6 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-beat * 12) + .05 * Math.sin(2 * Math.PI * 3000 * t); }
  const song = { sampleRate: rate, channels: [channel, channel] }, look = { width: 640, height: 360, look: 'spectrum', intensity: .8, title: 'Offline', artist: 'Test' };
  const renderer = createMusicReactiveRenderer(song, { fps: 30, ...look });
  assert.deepEqual([renderer.duration, renderer.fps, renderer.frames, renderer.sampleRate], [6, 30, 180, rate]);
  // The live loop: the beat pump samples every 60 Hz animation frame; every other one draws a video frame
  // (analyser bytes → features → beat pulse → smoothing → frame).
  const analyser = createOfflineAnalyser(song, { smoothingTimeConstant: 0 }), bytes = new Uint8Array(1024), analysis = { sampleRate: rate, fftSize: 2048 };
  const pump = createAnalyserPump(analyser, createBeatTracker(analysis), { bytes });
  let previous = null; const expected = contextHarness(), actual = contextHarness(), pulses = [];
  for (let tick = 0; tick < renderer.frames * 2; tick++) {
    pump.sample(tick / 60 * 1000);
    if (tick % 2) continue;
    const index = tick / 2, time = index / 30;
    const target = extractMusicReactiveFeatures(bytes, analysis), pulse = pump.take().pulse; pulses.push(pulse);
    previous = smoothMusicReactiveFeatures(previous, target, previous ? 1000 / 30 : 0);
    renderMusicReactiveFrame(expected.ctx, { ...look, time, ...previous, pulse });
    renderer.draw(actual.ctx, index);
  }
  assert.deepEqual(actual.trace, expected.trace, 'every drawing command matches the live pipeline');
  // beatHz equal to the frame rate is the earlier one-step-per-frame loop.
  const oneStep = createOfflineAnalyser(song, { smoothingTimeConstant: 0 }), legacy = createBeatTracker(analysis), slow = createMusicReactiveRenderer(song, { fps: 30, beatHz: 30, ...look });
  previous = null; const legacyTrace = contextHarness(), slowTrace = contextHarness();
  for (let index = 0; index < 60; index++) {
    const time = index / 30; oneStep.getByteFrequencyData(bytes, time);
    const target = extractMusicReactiveFeatures(bytes, analysis), pulse = legacy.push(bytes, time * 1000).pulse;
    previous = smoothMusicReactiveFeatures(previous, target, previous ? 1000 / 30 : 0);
    renderMusicReactiveFrame(legacyTrace.ctx, { ...look, time, ...previous, pulse });
    slow.draw(slowTrace.ctx, index);
  }
  assert.deepEqual(slowTrace.trace, legacyTrace.trace, 'beatHz: 30 keeps one beat sample per 30 fps frame');
  assert.ok(pulses.some(value => value > .5), 'the bass bursts drive the beat pulse');
  const again = contextHarness(), twice = contextHarness(), first = contextHarness();
  renderer.draw(again.ctx, 179); renderer.draw(twice.ctx, 179); renderer.draw(first.ctx, 0);
  assert.deepEqual(twice.trace, again.trace, 'redrawing the last frame repeats it');
  const fresh = contextHarness(); createMusicReactiveRenderer(song, { fps: 30, ...look }).draw(fresh.ctx, 0);
  assert.deepEqual(first.trace, fresh.trace, 'drawing an earlier frame starts the smoothing and beats again');
  const calm = contextHarness(), still = contextHarness();
  createMusicReactiveRenderer(song, { ...look, reducedMotion: true }).draw(calm.ctx, 30);
  renderMusicReactiveFrame(still.ctx, { ...look, time: 0, ...silent(), reducedMotion: true });
  assert.deepEqual(calm.trace, still.trace, 'reduced motion exports the calm cover frame');
  for (const options of [{ fps: 0 }, { fps: 121 }, { fps: '30' }, { fftSize: 1000 }, { beatHz: 0 }, { beatHz: 241 }, { beatHz: '60' }]) assert.throws(() => createMusicReactiveRenderer(song, options), RangeError);
  assert.throws(() => renderer.draw(actual.ctx, -1), RangeError);
  assert.throws(() => renderer.draw(actual.ctx, 1.5), RangeError);
  assert.throws(() => createMusicReactiveRenderer({ sampleRate: rate }), TypeError);
});

test('a frame splits into a picture and its words: together they are the whole frame', () => {
  // Everything between the opening reset and the closing restore; the two passes repeat only that wrapper.
  const body = trace => trace.slice(trace.findIndex(call => call[0] === 'clip') + 1, -1), draw = options => { const { ctx, trace, state } = contextHarness(); renderMusicReactiveFrame(ctx, options); assert.equal(state.depth, 0); return body(trace); };
  for (const look of MUSIC_REACTIVE_LOOKS) {
    const whole = draw(frame(look.id)), picture = draw({ ...frame(look.id), layer: 'picture' }), words = draw({ ...frame(look.id), layer: 'words' });
    assert.deepEqual([...picture, ...words], whole, look.id); assert.deepEqual(draw({ ...frame(look.id), layer: 'all' }), whole);
    assert.ok(picture.length && !picture.some(call => call[0] === 'fillText')); assert.equal(words.filter(call => call[0] === 'fillText').length, 2);
    assert.ok(!words.some(call => ['stroke', 'clearRect', 'arc'].includes(call[0])), 'the words pass leaves the picture alone');
  }
  assert.deepEqual(draw({ ...frame(), title: '', artist: '', layer: 'words' }), []);
  for (const layer of ['text', '', null, 1]) { const { ctx } = contextHarness(); if (layer === null) renderMusicReactiveFrame(ctx, { ...frame(), layer }); else assert.throws(() => renderMusicReactiveFrame(ctx, { ...frame(), layer }), RangeError); }
});
