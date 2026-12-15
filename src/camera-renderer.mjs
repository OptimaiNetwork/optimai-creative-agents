import { coverCrop } from './camera-runtime.mjs';
import { createLut } from './lut.mjs';

/** The looks that change the camera's own colours; they used to be CSS `ctx.filter`s, which some browsers ignore. */
export const CAMERA_LOOK_EFFECTS = Object.freeze(['film', 'neon', 'duotone']);
/** CPU looks run on a frame of at most this many pixels (the 640×360 tracking frame) and are drawn back scaled. */
export const CAMERA_LOOK_BUDGET = 640 * 360;
// Filter Effects matrices (sRGB, row-major 3×4 with offsets); CSS clamps to 0–1 after every function.
const sepia = a => { const b = 1 - a; return [.393 + .607 * b, .769 - .769 * b, .189 - .189 * b, 0, .349 - .349 * b, .686 + .314 * b, .168 - .168 * b, 0, .272 - .272 * b, .534 - .534 * b, .131 + .869 * b, 0]; };
const saturate = s => [.213 + .787 * s, .715 - .715 * s, .072 - .072 * s, 0, .213 - .213 * s, .715 + .285 * s, .072 - .072 * s, 0, .213 - .213 * s, .715 - .715 * s, .072 + .928 * s, 0];
const grayscale = a => { const b = 1 - a; return [.2126 + .7874 * b, .7152 - .7152 * b, .0722 - .0722 * b, 0, .2126 - .2126 * b, .7152 + .2848 * b, .0722 - .0722 * b, 0, .2126 - .2126 * b, .7152 - .7152 * b, .0722 + .9278 * b, 0]; };
const contrast = c => [c, 0, 0, .5 - .5 * c, 0, c, 0, .5 - .5 * c, 0, 0, c, .5 - .5 * c];
const unit = v => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/** The look's colour steps at `strength` (0–1): the same matrices as the CSS filters it replaces; empty for other effects or 0. */
export function cameraLookSteps(effect, strength) {
  const a = unit(strength);
  if (!a || !CAMERA_LOOK_EFFECTS.includes(effect)) return Object.freeze([]);
  const steps = effect === 'film' ? [sepia(a * .35), contrast(1 + a * .1), saturate(1 - a * .25)] : effect === 'neon' ? [saturate(1 + a * 1.4), contrast(1 + a * .18)] : [grayscale(a), contrast(1 + a * .1)];
  return Object.freeze(steps.map(m => Object.freeze(m)));
}
function lookColor(steps, rgb) {
  let [r, g, b] = rgb;
  for (const m of steps) [r, g, b] = [unit(m[0] * r + m[1] * g + m[2] * b + m[3]), unit(m[4] * r + m[5] * g + m[6] * b + m[7]), unit(m[8] * r + m[9] * g + m[10] * b + m[11])];
  return [r, g, b];
}
/** Apply a look to RGBA pixels in place (alpha kept) and return them; deterministic in every browser. */
export function applyCameraLook(rgba, effect, strength) {
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) || rgba.length % 4) throw new TypeError('Pass RGBA pixels as a Uint8ClampedArray or Uint8Array.');
  const steps = cameraLookSteps(effect, strength);
  if (!steps.length) return rgba;
  // Three steps unrolled into locals (an unused third step is the identity, a no-op inside 0–1): a 640×360 frame takes a few ms.
  const [a, b, c = contrast(1)] = steps;
  const [a0, a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, a11] = a, [b0, b1, b2, b3, b4, b5, b6, b7, b8, b9, b10, b11] = b, [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11] = c;
  for (let i = 0, n = rgba.length; i < n; i += 4) {
    const r0 = rgba[i] / 255, g0 = rgba[i + 1] / 255, k0 = rgba[i + 2] / 255;
    let r = a0 * r0 + a1 * g0 + a2 * k0 + a3, g = a4 * r0 + a5 * g0 + a6 * k0 + a7, k = a8 * r0 + a9 * g0 + a10 * k0 + a11;
    r = r < 0 ? 0 : r > 1 ? 1 : r; g = g < 0 ? 0 : g > 1 ? 1 : g; k = k < 0 ? 0 : k > 1 ? 1 : k;
    let R = b0 * r + b1 * g + b2 * k + b3, G = b4 * r + b5 * g + b6 * k + b7, K = b8 * r + b9 * g + b10 * k + b11;
    R = R < 0 ? 0 : R > 1 ? 1 : R; G = G < 0 ? 0 : G > 1 ? 1 : G; K = K < 0 ? 0 : K > 1 ? 1 : K;
    r = c0 * R + c1 * G + c2 * K + c3; g = c4 * R + c5 * G + c6 * K + c7; k = c8 * R + c9 * G + c10 * K + c11;
    rgba[i] = (r < 0 ? 0 : r > 1 ? 255 : r * 255) + .5 | 0; rgba[i + 1] = (g < 0 ? 0 : g > 1 ? 255 : g * 255) + .5 | 0; rgba[i + 2] = (k < 0 ? 0 : k > 1 ? 255 : k * 255) + .5 | 0;
  }
  return rgba;
}
const luts = new Map();
/** The look baked into a LUT for `gpu-pixels` (strength rounded to 1/100; the last 8 are kept); null when it changes nothing. */
export function cameraLookLut(effect, strength, { size = 33 } = {}) {
  const a = Math.round(unit(strength) * 100) / 100, steps = cameraLookSteps(effect, a);
  if (!steps.length) return null;
  const key = `${effect}:${a}:${size}`;
  let lut = luts.get(key);
  if (!lut) { lut = createLut(rgb => lookColor(steps, rgb), { size, title: `Camera ${effect}` }); if (luts.size >= 8) luts.delete(luts.keys().next().value); }
  else luts.delete(key);
  luts.set(key, lut);
  return lut;
}
const scratches = new WeakMap();
function scratchFor(owner, width, height) {
  let canvas = scratches.get(owner);
  if (!canvas) {
    canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : owner?.ownerDocument?.createElement?.('canvas') ?? globalThis.document?.createElement?.('canvas');
    if (!canvas) return null;
    scratches.set(owner, canvas);
  }
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  return canvas;
}
// The look on the CPU: the cropped, mirrored source on a frame within `budget` pixels, coloured, then drawn back at full size.
function drawLookOnCpu(ctx, source, effect, amount, mirror, budget) {
  const { width, height } = ctx.canvas, scale = Math.min(1, Math.sqrt(budget / (width * height)));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), scratch = scratchFor(ctx.canvas, w, h);
  const flat = scratch?.getContext('2d', { willReadFrequently: true });
  const target = flat ?? ctx, tw = flat ? w : width, th = flat ? h : height;
  drawCameraSource(target, source, source.width, source.height, tw, th, mirror);
  const image = target.getImageData(0, 0, tw, th);
  applyCameraLook(image.data, effect, amount);
  target.putImageData(image, 0, 0);
  if (flat) ctx.drawImage(scratch, 0, 0, width, height);
}
export function drawCameraSource(ctx, source, sourceWidth, sourceHeight, width, height, mirror) {
    const crop = coverCrop(sourceWidth, sourceHeight, width, height);
    ctx.save();
    if (mirror) {
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
    }
    ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height);
    ctx.restore();
}
export function drawCameraEffect(ctx, source, effect, strength, mirror, seconds, { look = null, budget = CAMERA_LOOK_BUDGET } = {}) {
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    const amount = Math.max(0, Math.min(1, strength));
    if (look) ctx.drawImage(look, 0, 0, width, height);
    else if (cameraLookSteps(effect, amount).length) drawLookOnCpu(ctx, source, effect, amount, mirror, Number.isFinite(budget) && budget >= 1 ? budget : CAMERA_LOOK_BUDGET);
    else drawCameraSource(ctx, source, source.width, source.height, width, height, mirror);
    if (effect === 'prism') {
        ctx.globalAlpha = amount * .2;
        ctx.globalCompositeOperation = 'screen';
        ctx.save();
        ctx.translate(amount * 14, 0);
        drawCameraSource(ctx, source, source.width, source.height, width, height, mirror);
        ctx.restore();
        ctx.fillStyle = '#832aff';
        ctx.fillRect(0, 0, width / 2, height);
        ctx.fillStyle = '#16dcec';
        ctx.fillRect(width / 2, 0, width / 2, height);
    }
    if (effect === 'neon' || effect === 'duotone') {
        const gradient = ctx.createLinearGradient(0, height, width, 0);
        gradient.addColorStop(0, effect === 'neon' ? '#a228ff' : '#37365b');
        gradient.addColorStop(1, effect === 'neon' ? '#15f9c6' : '#eefe73');
        ctx.globalCompositeOperation = effect === 'duotone' ? 'color' : 'soft-light';
        ctx.globalAlpha = effect === 'duotone' ? amount : amount * .65;
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    if (effect === 'film') {
        const vignette = ctx.createRadialGradient(width / 2, height / 2, height / 5, width / 2, height / 2, width / 1.5);
        vignette.addColorStop(0, 'transparent');
        vignette.addColorStop(1, `rgba(0,0,0,${amount * .65})`);
        ctx.fillStyle = vignette;
        ctx.fillRect(0, 0, width, height);
        ctx.globalAlpha = amount * .14;
        for (let i = 0; i < 180; i += 1) {
            const phase = i * 127.1 + Math.floor(seconds * 12) * 31.7;
            ctx.fillStyle = i % 2 ? '#fff' : '#000';
            ctx.fillRect((Math.sin(phase) * .5 + .5) * width, (Math.cos(phase * 1.7) * .5 + .5) * height, 2, 2);
        }
    }
    ctx.restore();
}
/**
 * Camera looks through a `gpu-pixels` processor: on WebGPU the look runs as a LUT on the card at full size; on the CPU (no
 * processor, or after a fallback) it is `drawCameraEffect`'s exact pixel path. Keep one `draw` in flight.
 */
export function createCameraLookRenderer({ pixels = null, budget = CAMERA_LOOK_BUDGET } = {}) {
  let staged = null, out = null;
  const make = () => typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : globalThis.document?.createElement?.('canvas') ?? null;
  return Object.freeze({
    get backend() { return pixels?.backend === 'webgpu' ? 'webgpu' : 'cpu'; },
    async draw(ctx, source, effect, strength, mirror, seconds, { signal } = {}) {
      const lut = pixels?.backend === 'webgpu' ? cameraLookLut(effect, strength) : null;
      staged ??= lut ? make() : null;
      if (!lut || !staged) { drawCameraEffect(ctx, source, effect, strength, mirror, seconds, { budget }); return { backend: 'cpu' }; }
      const { width, height } = ctx.canvas;
      staged.width = width; staged.height = height;
      drawCameraSource(staged.getContext('2d'), source, source.width, source.height, width, height, mirror);
      // A 2D target keeps the result readable by drawImage on every browser.
      if (!out) { out = make(); out.getContext('2d'); }
      const result = await pixels.frame(staged, { target: out, lut, signal });
      drawCameraEffect(ctx, source, effect, strength, mirror, seconds, { look: out });
      return { backend: result.backend };
    },
  });
}
export function drawFaceHalo(ctx, frame, mirror, seconds, strength) {
    if (!frame?.found || frame.anchors.length < 2)
        return;
    const w = ctx.canvas.width, h = ctx.canvas.height, left = frame.anchors[0], right = frame.anchors[1];
    const x = ((left.x + right.x) / 2) * w, y = ((left.y + right.y) / 2) * h;
    const radius = Math.hypot((left.x - right.x) * w, (left.y - right.y) * h) * 1.8;
    ctx.save();
    ctx.translate(mirror ? w - x : x, y - radius * .8);
    ctx.globalAlpha = strength;
    ctx.strokeStyle = '#d3ff89';
    ctx.shadowColor = '#9cfcc1';
    ctx.shadowBlur = 15;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, radius, radius * .24, -.15, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 8; i += 1) {
        const angle = i * Math.PI / 4 + seconds * .4;
        ctx.fillStyle = i % 2 ? '#d8c3ff' : '#e6ffb3';
        ctx.beginPath();
        ctx.arc(Math.cos(angle) * radius * 1.15, Math.sin(angle) * radius * .38, i % 2 ? 2 : 3.5, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}
/** Original procedural characters, with no downloaded likeness or face texture. */
export function createCameraAvatar(canvas, look, { THREE }) {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: false, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(960, 540, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#101216');
    const camera = new THREE.PerspectiveCamera(32, 16 / 9, .1, 100);
    camera.position.set(0, .45, 6.5);
    camera.lookAt(0, .1, 0);
    scene.add(new THREE.HemisphereLight('#e7fff5', '#24202d', 2.5));
    const key = new THREE.DirectionalLight('#e9ffc2', 4);
    key.position.set(-3, 4, 5);
    scene.add(key);
    const rim = new THREE.DirectionalLight('#a299ff', 3);
    rim.position.set(4, 1, -2);
    scene.add(rim);
    const colors = look === 'luna' ? { skin: '#c9afe9', suit: '#55536d', detail: '#e9fca8' } : look === 'pixel' ? { skin: '#ffc381', suit: '#504141', detail: '#afeeff' } : { skin: '#bdf887', suit: '#31483e', detail: '#dacbff' };
    const material = (color, metalness = 0) => new THREE.MeshStandardMaterial({ color, metalness, roughness: .45 });
    const skin = material(colors.skin, .18), dark = material('#171a21'), suit = material(colors.suit), detail = material(colors.detail, .4), white = material('#f5f6ed');
    const head = new THREE.Group();
    head.position.y = .3;
    scene.add(head);
    const mesh = (geometry, mat, x = 0, y = 0, z = 0, parent = head) => { const item = new THREE.Mesh(geometry, mat); item.position.set(x, y, z); parent.add(item); return item; };
    const headMesh = mesh(look === 'pixel' ? new THREE.BoxGeometry(1.55, 1.65, 1.05) : new THREE.SphereGeometry(1, 48, 40), skin);
    if (look !== 'pixel')
        headMesh.scale.set(.87, 1, .75);
    const eyeGeometry = new THREE.SphereGeometry(.2, 24, 20);
    const leftEye = mesh(eyeGeometry, white, -.34, .17, .67), rightEye = mesh(eyeGeometry, white, .34, .17, .67);
    const leftPupil = mesh(new THREE.SphereGeometry(.095, 20, 16), dark, -.34, .17, .84), rightPupil = mesh(new THREE.SphereGeometry(.095, 20, 16), dark, .34, .17, .84);
    const mouth = mesh(new THREE.SphereGeometry(.24, 28, 20), dark, 0, -.4, .69);
    mouth.scale.set(1.4, .2, .2);
    const leftBrow = mesh(new THREE.BoxGeometry(.35, .065, .08), dark, -.34, .5, .76), rightBrow = mesh(new THREE.BoxGeometry(.35, .065, .08), dark, .34, .5, .76);
    mesh(new THREE.SphereGeometry(.11, 16, 12), skin, 0, -.05, .84);
    if (look === 'luna') {
        for (const side of [-1, 1]) {
            const ear = mesh(new THREE.ConeGeometry(.3, .65, 3), skin, side * .63, .96);
            ear.rotation.z = side * -.23;
            mesh(new THREE.SphereGeometry(.09, 16, 12), detail, side * .56, -.23, .58);
        }
    }
    else if (look === 'orbit') {
        for (const side of [-1, 1]) {
            const ear = mesh(new THREE.CylinderGeometry(.22, .22, .18, 32), detail, side * .9, .02);
            ear.rotation.z = Math.PI / 2;
        }
        mesh(new THREE.CylinderGeometry(.035, .035, .4, 12), dark, .43, 1.02);
        mesh(new THREE.SphereGeometry(.11, 20, 16), detail, .43, 1.24);
    }
    else {
        mesh(new THREE.BoxGeometry(.5, .13, .17), detail, 0, .98);
        for (const side of [-1, 1])
            mesh(new THREE.BoxGeometry(.22, .35, .25), detail, side * .88, .1);
    }
    const torso = mesh(new THREE.SphereGeometry(.9, 40, 32), suit, 0, -1.18, 0, scene);
    torso.scale.set(1.15, .75, .65);
    mesh(new THREE.TorusGeometry(.18, .03, 12, 32), detail, 0, -.85, .54, scene);
    const floor = mesh(new THREE.CircleGeometry(3.5, 64), material('#20262a'), 0, -1.77, 0, scene);
    floor.rotation.x = -Math.PI / 2;
    const ring = mesh(new THREE.TorusGeometry(1.65, .014, 8, 100), detail, 0, -1.75, 0, scene);
    ring.rotation.x = -Math.PI / 2;
    let disposed = false;
    return {
        render(rig) {
            if (disposed)
                return;
            head.rotation.set(rig.pitch, rig.yaw, rig.roll);
            for (const [eye, pupil, blink] of [[leftEye, leftPupil, rig.blinkLeft], [rightEye, rightPupil, rig.blinkRight]]) {
                eye.scale.y = Math.max(.08, 1 - blink);
                pupil.scale.y = Math.max(.04, 1 - blink);
            }
            mouth.scale.y = .16 + rig.jaw * 1.25;
            mouth.scale.x = 1.25 + rig.smile * .65;
            mouth.position.y = -.4 + rig.smile * .05;
            leftBrow.position.y = rightBrow.position.y = .5 + rig.brow * .16;
            leftBrow.rotation.z = rig.smile * -.15;
            rightBrow.rotation.z = rig.smile * .15;
            renderer.render(scene, camera);
        },
        dispose() {
            if (disposed)
                return;
            disposed = true;
            const geometries = new Set(), materials = new Set();
            scene.traverse(object => { if (object instanceof THREE.Mesh) {
                geometries.add(object.geometry);
                for (const mat of Array.isArray(object.material) ? object.material : [object.material])
                    materials.add(mat);
            } });
            geometries.forEach(geometry => geometry.dispose());
            materials.forEach(mat => mat.dispose());
            renderer.dispose();
            renderer.forceContextLoss();
        },
    };
}
