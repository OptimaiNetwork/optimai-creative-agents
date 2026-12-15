# Reusable camera and avatar agents

`camera-stage` and `avatar-stage` share portable browser engines. The Studio supplies its dialog, authentication, camera permission buttons, capture controls and explicit media handoff. These UI responsibilities do not enter the SDK.

| Module | Responsibility |
| --- | --- |
| `camera-runtime` | Bounded rig math, speed-adaptive rig smoothing, face-loss reset, safe recipe settings and camera leases |
| `landmark-filter` | One-Euro scalar and vector filters for face and pose landmarks |
| `camera-tracking` | One frame in flight, throttling, timeout/cancellation and worker lifecycle |
| `camera-worker` | Checksum verification and MediaPipe VIDEO inference in a host worker |
| `camera-renderer` | Canvas effects, face-anchored halo and original procedural avatars |
| `vision-runtime` | Shared cache-first, checksum-verified model download and owned model buffers |

The host pins its MediaPipe executable module and WASM files on its own origin. `installCameraWorker(vision)` receives that imported module. `createFaceTracker(buffer, { workerFactory, wasmBaseUrl, onFace, onError, signal })` receives a host worker factory and a same-origin WASM path; it never downloads executable code. Its initialized task uses VIDEO mode, one face, blendshapes and transformation matrices. The worker checks the fixed face-model checksum again before task creation.

```js
import { loadVisionModelBuffer } from '@optimai/creative-agents/vision-runtime';
import { createFaceTracker } from '@optimai/creative-agents/camera-tracking';

const modelBuffer = await loadVisionModelBuffer('face-reference', {
  signal,
  onProgress,
  downloadIfMissing: true,
});
const tracker = await createFaceTracker(modelBuffer, {
  signal,
  workerFactory: () => new Worker(new URL('./camera.worker.js', import.meta.url), { type: 'module' }),
  wasmBaseUrl: '/vendor/mediapipe/1.1.0',
  onFace,
  onError,
});
tracker.submit(unmirroredFrameCanvas, performance.now());
// On close, account change or hidden document:
tracker.dispose();
```

`loadVisionModelBuffer` returns an owned copy of the same verified memory/Cache API weights the still-image vision agents use; `downloadIfMissing: false` is strictly cache-only. Automatic setup should be visible, cancellable, cache-first and defer network on data-saving or slow connections. Camera permission must remain a separate user action. The face model is about 3.6 MB; the pinned local runtime/WASM is loaded separately during worker initialization.

For 3D rendering, inject a host's pinned Three module:

```js
import { createCameraAvatar } from '@optimai/creative-agents/camera-renderer';

const avatar = createCameraAvatar(canvas, 'orbit', { THREE });
const smoother = createFaceRigSmoother(); // one per preview loop
avatar.render(smoother.next(faceRigAt(frame, now, mirror), now));
avatar.dispose();
```

Avatars are original procedural characters. They animate geometry from bounded face coefficients and use no likeness texture. Matrix packing is column-major, matching MediaPipe's serialized MatrixData. Mirroring is applied to the visible output and rig, after unmirrored inference, so left/right face coefficients remain consistent. A missing live face releases the rig toward neutral after 500 ms. The One-Euro rig smoother keeps the avatar still while the head rests and lets turns and blinks through without the lag of a fixed moving average; see [landmark smoothing](./runtimes.md#landmark-smoothing).

Film, Neon and Duotone colour the camera's own pixels instead of using CSS `ctx.filter`, which some browsers ignore, so each look is the same everywhere. `drawCameraEffect` runs them on the CPU on a frame of at most `CAMERA_LOOK_BUDGET` pixels (640×360, the tracking frame) and draws it back scaled; the math is the CSS filter matrices with a clamp after each step, within two levels of Chrome's own `ctx.filter`. To run them on the graphics card instead, share your `gpu-pixels` processor: `const looks = createCameraLookRenderer({ pixels })`, then `await looks.draw(ctx, input, effect, strength, mirror, seconds)` once per frame (one in flight). On WebGPU the look runs as a 33³ LUT (`cameraLookLut`) at full size; on the CPU it is the exact path. `applyCameraLook(rgba, effect, strength)` colours any pixels directly.

To finish live frames with a grade, a film LUT or a print look, hand the stage canvas (or the `<video>`, or a WebCodecs `VideoFrame`) to a `gpu-pixels` processor once per frame: `await pixels.frame(stageCanvas, { target: shownCanvas, print: 'riso' })`. On WebGPU the frame goes from the source to the card to the canvas with no read-back, and without WebGPU the same call runs on the CPU. Keep one frame in flight, and if a frame rejects with `code: 'canvas-taken'`, swap in a new canvas. See [camera and video frames on the graphics card](./runtimes.md#camera-and-video-frames-on-the-graphics-card).

Camera and portrait pixels remain local. Model requests contact only the fixed official weight URL, with credentials omitted and no referrer. Cache and network responses are size-bounded before SHA-256 validation. Hosts retain ownership of consent, local exports and any later cloud Studio handoff.
