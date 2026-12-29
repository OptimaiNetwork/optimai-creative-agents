# Music and motion engines

Two browser engines extend the catalog in SDK 0.4.0 / workspace contract 1.2, and run unchanged on workspace contract 1.6. They use selected local media, have no cloud provider, and require no model download. The portable v1 manifest still carries only a declarative recipe. An application must install the matching reviewed adapter before it can run these workspaces.

## Sound Canvas (`music-reactive`)

The `music/reactive` workspace draws four original looks: Orbital bloom, Silk ribbons, Spectrum stage and Midnight aurora. The engine is dependency-free, deterministic and bounded. Its input is playback time and actual analyser data. Normalized frequency bytes are display signals, **not** loudness, BPM, beat timestamps or a music transcription. For tempo and beats, add the separate beat tracker below.

```js
import {
  extractMusicReactiveFeatures,
  smoothMusicReactiveFeatures,
  renderMusicReactiveFrame,
} from '@optimai/creative-agents/music-reactive';

analyser.fftSize = 2048;
analyser.smoothingTimeConstant = 0;
const bytes = new Uint8Array(analyser.frequencyBinCount);
analyser.getByteFrequencyData(bytes);
const measured = extractMusicReactiveFeatures(bytes, {
  sampleRate: audioContext.sampleRate, fftSize: analyser.fftSize,
});
// Retain the prior result between frames. Reset it to null after a seek/source change.
const features = smoothMusicReactiveFeatures(previousFeatures, measured, elapsedMs);
renderMusicReactiveFrame(canvas.getContext('2d'), {
  width: canvas.width, height: canvas.height, time: audio.currentTime,
  look: 'orbital', intensity: 0.7, title: 'Your song', ...features,
  reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
});
```

The host owns the audio graph, file selection, playback, canvas, recording and disposal. Use one `MediaElementAudioSourceNode` per media element and route it to an analyser, speakers and a `MediaStreamAudioDestinationNode`. Full-song recording can combine `canvas.captureStream()` with a **clone** of the destination audio track. Stop cloned export tracks without destroying the reusable audio graph. Check `MediaRecorder.isTypeSupported()`, handle runtime encoder failures, wait for a real seek to the beginning, bound retained chunks, and discard a canceled or hidden-tab recording instead of presenting it as complete. If recording APIs are absent, provide preview and still export. The [`video-export`](./host-integration.md#export-video-with-webcodecs-or-the-recorder) module provides these recorder helpers (`chooseRecorderType`, `readMediaForExport`, `waitMediaReady`, `rewindMedia`, `waitForExportSetup`) and, with the optional `mediabunny` peer, a frame-by-frame WebCodecs path that does not depend on playback. For that path, decode the song to an `AudioBuffer` and read it with `createOfflineAnalyser` (`offline-analyser` subpath): it returns the same bytes a live analyser would show at each frame's time, so the export looks like playback, runs faster than real time and keeps going in a hidden tab. Pass `smoothingTimeConstant: 0` there too when the elapsed-time smoother runs after it.

`createMusicReactiveRenderer(song, { fps, look, intensity, title, artist, reducedMotion, beatSync })` does all of that in one object: `renderer.draw(ctx, frame)` reads the song at `frame / fps`, extracts features, runs the same flash-limited beat tracker and elapsed-time smoothing as playback, and draws the frame (width and height default to the canvas). `renderer.frames` covers the song. Draw frames in order; an earlier frame starts the smoothing again, so an export that restarts stays correct. Pass it as `render: frame => renderer.draw(ctx, frame)` with `audio: song` to `exportCanvasVideo`.

### Sharp words over a finish

`renderer.draw(ctx, frame, { layer })` draws a frame in two passes: `'picture'` leaves out the title, artist and lyrics, `'words'` draws only those. Put a `finish` between them and a riso or halftone video keeps its small text sharp:

```js
const video = await exportCanvasVideo({ probe, mediabunny, canvas, audio: song, frames: renderer.frames, fps: 30,
  render: frame => renderer.draw(ctx, frame, { layer: 'picture' }),
  finish: { print: { look: 'riso', scale: 2 }, overlay: (ctx, frame) => renderer.draw(ctx, frame, { layer: 'words' }) } });
```

Both passes share the frame's beats. Without `layer` a frame is drawn whole, as before. `renderMusicReactiveFrame` takes `layer` too, for a preview.

### Beat sync (`beat-tracker`)

`beat-tracker` reads the same analyser bytes and finds onsets, tempo and beats on the device. It has no dependencies, no timers and no model, and it runs in Node for tests.

1. **Onsets.** Spectral flux on 24 logarithmic bands (30 Hz–11 kHz) counts how much each band rose since the last frame. An onset is a rising crossing of an adaptive threshold: `0.012 + sensitivity × median(flux over the last second)`.
2. **Tempo.** Every pair of recent onsets (eight seconds, at most 64) votes for the tempo of its interval and of its halves, thirds and quarters. This is the autocorrelation of the onset train on a log-tempo axis. A mild prior around 120 BPM breaks ties, and a doubled tempo that the onsets support almost as well wins, so off-beat hi-hats do not halve the count. An **octave check** then weighs the onsets that land on the beats against those on the half-beats: half-beats about as strong as the beats move the tempo up an octave (within `maxBpm`), and half-beats well under half as strong move it down (within `minBpm`). Fast songs read at frame-rate jitter keep their full tempo, and a few faint off-beats no longer double a slow song. `estimateTempo(times, { octaveCheck: false })` skips it. Confidence measures how tightly the onsets sit on the chosen grid, above what chance would give.
3. **Beat clock.** A second-order phase-locked loop predicts each beat from the tempo and pulls its phase and period toward onsets that land near a prediction. It keeps time through a fill and drops the lock after four seconds without onsets.

```js
import { createBeatTracker, prefersReducedMotion } from '@optimai/creative-agents/beat-tracker';

const beats = createBeatTracker({
  sampleRate: audioContext.sampleRate, fftSize: analyser.fftSize,
  reducedMotion: prefersReducedMotion(),
});
// Every animation frame, after analyser.getByteFrequencyData(bytes):
const beat = beats.push(bytes, audio.currentTime * 1000);
renderMusicReactiveFrame(ctx, { ...frameOptions, ...features, pulse: beat.pulse });
// beat.onset, beat.bpm, beat.confidence, beat.locked, beat.beat, beat.phase (0 → 1)
```

Pass the **playback** time, not the wall clock, so beats follow pauses and seeks. A backwards step or a jump of more than a second resets the tracker. On tracked synthetic material, predicted beats land within about one frame of the true beat: under 25 ms at 60 fps and under 45 ms at 30 fps. Synthetic songs from 70 to 180 BPM lock at full tempo at both rates. Audible eighth-note hi-hats over a slow kick can still read as the eighth-note tempo: that is the faster of two fair readings, and the pulse stays on the beat.

#### Sample every animation frame, draw at your own rate

A preview that draws at 30 fps should still feed the tracker on every animation frame (usually 60 Hz): onsets are timed twice as finely, and a beat that falls on an undrawn frame still reaches the next drawn one. `createAnalyserPump(analyser, tracker)` does both:

```js
import { createAnalyserPump, createBeatTracker } from '@optimai/creative-agents/beat-tracker';

const pump = createAnalyserPump(analyser, createBeatTracker({ sampleRate: audioContext.sampleRate, fftSize: analyser.fftSize }));
let lastDraw = 0;
requestAnimationFrame(function tick(now) {
  if (!audio.paused) pump.sample(audio.currentTime * 1000);       // every frame
  if (now - lastDraw >= 1000 / 30) {                              // 30 fps draw
    const beat = pump.take();                                     // beat/onset/flash since the last draw
    renderMusicReactiveFrame(ctx, { ...frameOptions, ...extractMusicReactiveFeatures(pump.bytes, analysis), pulse: beat?.pulse ?? 0 });
    lastDraw = now;
  }
  requestAnimationFrame(tick);
});
```

`sample(timeMs)` reads the analyser into `pump.bytes` and pushes one frame; a repeated time (a paused or coarse media clock) is skipped. `take()` returns the latest frame with `onset`, `beat` and `flash` set when any frame since the previous take had them, plus `samples`, `onsets` and `beats` counts; it is `null` before the first sample. `pump.start(() => audio.paused ? NaN : audio.currentTime * 1000)` runs the loop for you and returns `stop`. An offline analyser works too, since it gets the time in seconds. `createMusicReactiveRenderer` samples beats the same way between exported frames (`beatHz`, default 60), so a 30 fps export matches the 60 Hz preview; `beatHz: 30` restores one sample per frame.

**Photosensitivity.** `pulse` is a 0–1 envelope that starts only on a *flash-limited* beat. `createFlashLimiter()` allows at most three flashes in any one second, evenly spaced, as [WCAG 2.3.1](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold) requires, and the cap cannot be raised. Sound Canvas uses the pulse to swell geometry only. It never changes colour or brightness. With reduced motion, the tracker still reports tempo and beats, but `flash` is always false and `pulse` is 0. The renderer also ignores `pulse` when `reducedMotion` is set. The limiter is shared: `accessibility` exports the same `createFlashLimiter`, plus `measureFlashes` and `frameLuminance` to check a rendered visualizer, `reducedMotionSettings('music-reactive', settings)` for the calm variant and `describeAgentOutput('music-reactive', settings, { media: 'video' })` for its alt text. See [reduced motion and alt text](./host-integration.md#respect-reduced-motion-and-describe-every-export).

`estimateTempo(onsetTimesMs)`, `logBandSpectrum` and `spectralFlux` expose the pure steps. To check that an edit cuts on the beat, pass the tracker's beat times to `checkCutAlignment` in `verify`.

### Lyrics on the beat (`lyrics`)

`parseLyrics` reads an `.lrc` or `.srt` file, from text or bytes, and every exported frame can carry the words:

```js
import { describeLyrics, parseLyrics } from '@optimai/creative-agents/lyrics';
import { createMusicReactiveRenderer } from '@optimai/creative-agents/music-reactive';

const lyrics = parseLyrics(await file.arrayBuffer());
describeLyrics(lyrics, { duration: song.duration }); // "24 lines, 0:12 to 3:05."
const renderer = createMusicReactiveRenderer(song, { look: 'aurora', lyrics, lyricsOffset: 0.2 }); // 0.2 s later
```

- **Files.** LRC with repeated times, `[offset:]`, `[ti:]`, `[ar:]` and `<mm:ss.xx>` word times; SRT with its styling tags dropped. Lines at the same time, such as a translation, share the screen. At most 256 KB, 2,000 lines and 240 characters a line. A file is refused rather than guessed at: a `LyricsError` has a `code` and the `line`.
- **Timing.** A line appears dimmed, and its words light up on the beats nearest their turn. Without a tempo they keep an even pace, and word times in the file always win. A line without word times is not aligned to the singing.
- **Flashes.** A word brightens once and never dims again, and lines start at least a third of a second apart, so text goes on and off at most three times a second. A line with no room is skipped (`track.skipped`). The beat swells the current word without changing its brightness.
- **Calm motion.** With `reducedMotion`, whole lines appear at once and nothing swells.
- **Layout.** `layoutCaption` balances the lines inside a box and picks an ink, with a scrim when needed, that keeps 4.5:1 over every color in `surfaces`. In a portrait frame the words stay clear of the `vertical` [safe zone](./runtimes.md#safe-zones). Right-to-left lines, and scripts without spaces, light a line at a time.

For a live preview, make one track and pass its frame on: `renderMusicReactiveFrame(ctx, { ...frameOptions, lyrics: track.at(audio.currentTime, pump.take()) })`, where `track = createLyricsTrack(lyrics, { offset, reducedMotion })`. `drawLyrics` draws the same frame over any canvas.

## Frame Sculpture (`frame-sculpture`)

The `frame/sculpture` workspace extracts up to twelve actual frames from selected video and arranges them as textured planes. It is explicitly a **2.5D composition, not 3D reconstruction**. Local MP4/WebM/MOV/M4V clips are decoded using the browser's installed codecs; PNG/JPEG/WebP stills become one plane. Animated GIF extraction is unsupported. Source files are limited to 64 MB and video to 60 seconds; textures are reduced to a 768-pixel edge.

```js
import { extractFrameSamples, createFrameSculptureStage } from '@optimai/creative-agents/frame-sculpture';
import { describeProgress } from '@optimai/creative-agents/progress';
const abort = new AbortController();
const result = await extractFrameSamples(selectedFile, {
  count: 8, signal: abort.signal, onProgress: (done, total, event) => showProgress(describeProgress(event)), // "Frame 4 of 8"
});
const stage = await createFrameSculptureStage(container, {
  layout: 'fan', spacing: 0.26, spread: 0.8,
}, { onError: showError });
stage.frames(result.frames); // Takes ownership after validating the complete frame set.
const png = await stage.png();
const recipe = stage.configuration(); // Settings, sample times and camera; no source file bytes.
stage.dispose(); // Releases renderer, textures, retained canvases, observers and listeners.
```

For a video of the composition, `stage.turntable()` orbits the view the creator framed around its target and returns `{ canvas, width, height, degrees, draw(frame, frames), close() }`. The canvas has even video sides from the stage's aspect (longer side `edge`, 1280 by default) or explicit `width`/`height`; `degrees` (360 by default, negative to turn the other way) is the orbit per clip, and a full orbit never repeats its first frame, so the clip loops. While it is open, the stage stops its auto-orbit and ignores resizes; `close()` puts the camera, size and motion back. `FRAME_SCULPTURE_TURNTABLE` holds the default clip (6 s at 30 fps), `turntableAngle` and `turntableSize` the maths:

```js
import { exportCanvasVideo, exportFrameCount, probeVideoExport } from '@optimai/creative-agents/video-export';
const spin = stage.turntable(), frames = exportFrameCount(6, 30);
try {
  const probe = await probeVideoExport({ width: spin.width, height: spin.height, fps: 30, audio: false, mediabunny });
  const video = await exportCanvasVideo({ probe, mediabunny, canvas: spin.canvas, frames, fps: 30, render: frame => spin.draw(frame, frames) });
} finally { spin.close(); }
```

Three.js is an optional pinned peer. Hosts may supply their reviewed `THREE` and `OrbitControls` through `createFrameSculptureStageWithRuntime()`; this avoids duplicate engines. If transferring the frame set fails, the caller must invoke `releaseFrameSamples()`. The renderer respects reduced motion, hidden tabs and off-screen visibility. Keep original source media alongside exported configurations; the JSON is a composition record, not an embedded media archive.
