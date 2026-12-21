/**
 * The color grade and 3D LUT on the graphics card. Original and dependency-free:
 * one WebGPU compute pass runs `gradePixels` and then `applyLut` on every pixel
 * of an RGBA buffer, with the same arguments, the same validation and the same
 * order as the CPU path in `color-grade` and `lut`.
 *
 * The shader reads the CPU's own sRGB decode and 65536-step encode tables and
 * hashes grain from the same integers, so a GPU result is the CPU result to
 * within one level per channel (float32 rounding); alpha is never touched.
 * Where WebGPU is missing, refused or lost, the processor runs the CPU functions
 * instead and says why (`backend`, `reason`), so callers never branch.
 *
 * `print()` runs the `print` module's per-cell looks (Bayer, blue noise, riso and
 * halftone) the same way: a histogram pass, then the CPU's own tone and darkness
 * tables, then cell and pixel passes in integer math. Bayer and blue noise come
 * back byte for byte; riso's ink split and halftone's dot edges are float32, so a
 * rare cell or edge pixel differs. Floyd–Steinberg is serial and stays on the CPU.
 */
import { GRADE_LIMITS, gradePixels, isIdentityGrade, resolveGrade } from './color-grade.mjs';
import { applyLut } from './lut.mjs';
import { bayerMatrix, blueNoiseMatrix, planPrintGrain, PRINT_DOTS, PRINT_ELLIPSE, printDarkTable, printPixels, printScreen, printToneLevels, resolvePrint } from './print.mjs';

export const GPU_PIXEL_LIMITS = Object.freeze({ pixels: 16_000_000, workgroup: 64, dispatch: 65535, side: 8192 });

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
// The CPU's encode table packed four levels to a word.
const ENCODE = (() => {
  const bytes = Uint8Array.from({ length: 65536 }, (_, index) => { const v = index / 65535; return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)); });
  return new Uint32Array(bytes.buffer);
})();
const FLAG = Object.freeze({ grade: 1, lut: 2, grain: 4 });

/** WGSL for the pass: bindings 0 pixels (rgba8 as u32), 1 settings, 2 decode table then LUT, 3 encode table. */
export const GPU_PIXEL_SHADER = /* wgsl */ `
struct Settings {
  width: u32, start: u32, count: u32, flags: u32,
  seed: u32, size: u32, pad0: u32, pad1: u32,
  gain: f32, contrast: f32, fade: f32, saturation: f32,
  vibrance: f32, wa: f32, wb: f32, grain: f32,
  sa: f32, sb: f32, ha: f32, hb: f32,
  amount: f32, pad2: f32, pad3: f32, pad4: f32,
  dmin: vec4<f32>, dmax: vec4<f32>,
};
@group(0) @binding(0) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(1) var<uniform> s: Settings;
@group(0) @binding(2) var<storage, read> tables: array<f32>;
@group(0) @binding(3) var<storage, read> encodeTable: array<u32>;

fn hash(x: u32, y: u32, seed: u32) -> f32 {
  var h = (x * 0x27d4eb2du) ^ (y * 0x165667b1u) ^ seed;
  h = (h ^ (h >> 15u)) * 0x85ebca6bu;
  h = (h ^ (h >> 13u)) * 0xc2b2ae35u;
  return f32(h ^ (h >> 16u)) / 4294967296.0;
}
fn cbrt(v: f32) -> f32 { return select(0.0, pow(v, 1.0 / 3.0), v > 0.0); }
fn encode(v: f32) -> u32 {
  let i = select(select(u32(floor(v * 65535.0 + 0.5)), 65535u, v >= 1.0), 0u, v <= 0.0);
  return (encodeTable[i >> 2u] >> ((i & 3u) * 8u)) & 255u;
}
fn tone(L: f32) -> f32 {
  let t = select(0.5 + (L - 0.6) / 0.4 * 0.5, L / 0.6 * 0.5, L < 0.6);
  let k = t * t * (3.0 - 2.0 * t);
  return select(0.6 + (k - 0.5) * 2.0 * 0.4, k * 2.0 * 0.6, k < 0.5);
}
fn grade(c: vec3<u32>, x: u32, y: u32) -> vec3<u32> {
  let r = tables[c.r] * s.gain; let g = tables[c.g] * s.gain; let b0 = tables[c.b] * s.gain;
  let l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b0);
  let m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b0);
  let q = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b0);
  var L = clamp(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * q, 0.0, 1.0);
  var a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * q;
  var b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * q;
  L = L + s.contrast * (tone(L) - L);
  L = s.fade + L * (1.0 - s.fade);
  let chroma = sqrt(a * a + b * b);
  let scale = s.saturation * (1.0 + s.vibrance * (1.0 - min(chroma / 0.2, 1.0)));
  a = a * scale + s.wa * L; b = b * scale + s.wb * L;
  let shadow = (1.0 - L) * (1.0 - L); let highlight = L * L;
  a = a + s.sa * shadow + s.ha * highlight; b = b + s.sb * shadow + s.hb * highlight;
  if ((s.flags & 4u) != 0u) { L = L + (hash(x, y, s.seed) + hash(x, y, s.seed ^ 0x9e3779b9u) - 1.0) * s.grain * (0.35 + 2.6 * L * (1.0 - L)); }
  let p = L + 0.3963377774 * a + 0.2158037573 * b; let n = L - 0.1055613458 * a - 0.0638541728 * b; let u = L - 0.0894841775 * a - 1.291485548 * b;
  let pl = p * p * p; let nl = n * n * n; let ul = u * u * u;
  return vec3<u32>(encode(4.0767416621 * pl - 3.3077115913 * nl + 0.2309699292 * ul), encode(-1.2684380046 * pl + 2.6097574011 * nl - 0.3413193965 * ul), encode(-0.0041960863 * pl - 0.7034186147 * nl + 1.707614701 * ul));
}
fn lut(c: vec3<u32>) -> vec3<u32> {
  let size = s.size; let top = f32(size - 1u);
  let pos = clamp((vec3<f32>(c) / 255.0 - s.dmin.xyz) / (s.dmax.xyz - s.dmin.xyz) * top, vec3<f32>(0.0), vec3<f32>(top));
  let i = min(vec3<u32>(floor(pos)), vec3<u32>(size - 2u));
  let f = pos - vec3<f32>(i);
  let base = 256u + ((i.z * size + i.y) * size + i.x) * 3u; let dg = size * 3u; let db = size * size * 3u;
  var out = vec3<u32>(0u);
  for (var k = 0u; k < 3u; k = k + 1u) {
    let o = base + k;
    let c00 = tables[o] + (tables[o + 3u] - tables[o]) * f.x; let c10 = tables[o + dg] + (tables[o + dg + 3u] - tables[o + dg]) * f.x;
    let c01 = tables[o + db] + (tables[o + db + 3u] - tables[o + db]) * f.x; let c11 = tables[o + db + dg] + (tables[o + db + dg + 3u] - tables[o + db + dg]) * f.x;
    let near = c00 + (c10 - c00) * f.y;
    let v = clamp(near + ((c01 + (c11 - c01) * f.y) - near) * f.z, 0.0, 1.0);
    out[k] = u32(floor(f32(c[k]) + (v * 255.0 - f32(c[k])) * s.amount + 0.5));
  }
  return out;
}
@compute @workgroup_size(${GPU_PIXEL_LIMITS.workgroup})
fn main(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let index = (wg.y * groups.x + wg.x) * ${GPU_PIXEL_LIMITS.workgroup}u + li;
  if (index >= s.count) { return; }
  let word = pixels[index];
  var c = vec3<u32>(word & 255u, (word >> 8u) & 255u, (word >> 16u) & 255u);
  let pixel = s.start * s.width + index;
  if ((s.flags & 1u) != 0u) { c = grade(c, pixel % s.width, pixel / s.width); }
  if ((s.flags & 2u) != 0u) { c = lut(c); }
  pixels[index] = (word & 0xff000000u) | c.r | (c.g << 8u) | (c.b << 16u);
}
`;

// Same checks and words as the CPU functions, so both paths refuse the same calls.
function checkPixels(rgba, width, height, rows, label) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > GPU_PIXEL_LIMITS.pixels) throw new RangeError(`${label} size must be whole pixels within 16 million.`);
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) || rgba.length < width * height * 4) throw new TypeError(`${label} pixels must be an RGBA Uint8ClampedArray of width × height × 4.`);
  const [start, end] = rows ?? [0, height];
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > height || start > end) throw new RangeError(`${label} rows must be a [start, end) range inside the image.`);
  return [start, end];
}
const resolve = grade => typeof grade === 'string' || !Object.isFrozen(grade) ? resolveGrade(grade) : grade;
const isLut = lut => lut && Number.isInteger(lut.size) && lut.size >= 2 && lut.size <= 65 && lut.table instanceof Float32Array && lut.table.length === lut.size ** 3 * 3 && lut.domainMin?.length === 3 && lut.domainMax?.length === 3;

/**
 * The settings block the shader reads (32 words): the grade's working numbers,
 * computed exactly as the CPU grade computes them, plus the band and the LUT.
 */
export function gpuPixelSettings({ width, start = 0, count, grade = null, seed = 0, lut = null, amount = 1 }) {
  const buffer = new ArrayBuffer(128), words = new Uint32Array(buffer), floats = new Float32Array(buffer);
  let flags = 0;
  if (grade && !isIdentityGrade(grade)) {
    flags |= FLAG.grade | (grade.grain ? FLAG.grain : 0);
    const turn = Math.PI / 180;
    floats.set([2 ** grade.exposure, grade.contrast * 2, grade.fade, grade.saturation, grade.vibrance, grade.tint * 0.04, grade.temperature * 0.04, grade.grain * 0.09,
      grade.shadowTint * Math.cos(grade.shadowHue * turn), grade.shadowTint * Math.sin(grade.shadowHue * turn), grade.highlightTint * Math.cos(grade.highlightHue * turn), grade.highlightTint * Math.sin(grade.highlightHue * turn)], 8);
  }
  if (lut && amount) { flags |= FLAG.lut; floats[20] = amount; floats.set([...lut.domainMin, 0, ...lut.domainMax, 1], 24); }
  words.set([width, start, count, flags, (seed | 0) >>> 0, lut ? lut.size : 2], 0);
  return { buffer, flags };
}

/** The workgroup grid for `count` pixels, kept within the per-dimension dispatch limit. */
export function gpuPixelDispatch(count) {
  const groups = Math.max(1, Math.ceil(count / GPU_PIXEL_LIMITS.workgroup)), x = Math.min(groups, GPU_PIXEL_LIMITS.dispatch);
  return [x, Math.ceil(groups / x)];
}

/** The looks `print()` runs on the graphics card; the rest (Floyd–Steinberg) run on the CPU. */
export const GPU_PRINT_LOOKS = Object.freeze(['riso', 'halftone', 'bayer', 'blue-noise']);
const LOOK_CODE = Object.freeze({ bayer: 0, 'blue-noise': 1, riso: 2, halftone: 3 });
// Words of the print tables buffer: tone levels, darkness, the 8×8 Bayer matrix, the 64×64 blue-noise tile.
const TABLE = Object.freeze({ level: 0, dark: 256, bayer: 512, noise: 576, words: 576 + 4096 });

/**
 * WGSL for `print()`: entry points `histogram`, `cells` and `dither` (Bayer, blue noise, riso), or `histogram`, `rows`,
 * `cols` and `halftone`. Bindings 0 pixels (rgba8 as u32), 1 settings, 2 work (histogram, then cell bits or the summed-area table), 3 tables.
 */
export const GPU_PRINT_SHADER = /* wgsl */ `
struct Print {
  width: u32, height: u32, gw: u32, gh: u32,
  look: u32, scale: u32, cell: u32, mix: u32,
  count: u32, cells: u32, base: u32, stride: u32,
  ink: vec4<u32>, paper: vec4<u32>, inkB: vec4<u32>,
  grainA: vec4<u32>, grainB: vec4<u32>, shift: vec4<i32>,
  absA: vec4<f32>, absB: vec4<f32>, dots: vec4<f32>,
  screen: vec4<f32>,
};
@group(0) @binding(0) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(1) var<uniform> p: Print;
@group(0) @binding(2) var<storage, read_write> work: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read> tables: array<u32>;
var<workgroup> bins: array<atomic<u32>, 256>;

fn id(wg: vec3<u32>, li: u32, groups: vec3<u32>) -> u32 { return (wg.y * groups.x + wg.x) * 64u + li; }
fn luma(word: u32) -> u32 { return (54u * (word & 255u) + 183u * ((word >> 8u) & 255u) + 19u * ((word >> 16u) & 255u) + 128u) >> 8u; }
fn level(v: u32) -> u32 { return tables[${TABLE.level}u + v]; }
fn gain(x: f32) -> f32 { return x * (1.0 - p.absA.w) + x * x * p.absA.w; }
fn grain(x: u32, y: u32, g: vec4<u32>) -> u32 {
  var u = (x + g.x) & 63u; var v = (y + g.y) & 63u;
  if ((g.z & 1u) != 0u) { u = 63u - u; }
  if ((g.z & 2u) != 0u) { v = 63u - v; }
  if ((g.z & 4u) != 0u) { let t = u; u = v; v = t; }
  return tables[${TABLE.noise}u + v * 64u + u];
}
fn mixed(word: u32, printed: vec3<u32>) -> u32 {
  var out = word & 0xff000000u;
  for (var k = 0u; k < 3u; k = k + 1u) {
    let o = i32((word >> (k * 8u)) & 255u);
    out = out | (u32(o + (((i32(printed[k]) - o) * i32(p.mix) + 128) >> 8u)) << (k * 8u));
  }
  return out;
}

@compute @workgroup_size(64)
fn histogram(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  for (var k = 0u; k < 4u; k = k + 1u) { atomicStore(&bins[li + k * 64u], 0u); }
  workgroupBarrier();
  let index = id(wg, li, groups);
  if (index < p.count) { atomicAdd(&bins[luma(pixels[index])], 1u); }
  workgroupBarrier();
  for (var k = 0u; k < 4u; k = k + 1u) { let n = atomicLoad(&bins[li + k * 64u]); if (n != 0u) { atomicAdd(&work[li + k * 64u], n); } }
}

// One thread per cell: its mean colour (rounded like the CPU), then the ink bits.
fn duotone(c: vec3<f32>) -> vec2<f32> {
  let t = vec3<f32>(1.0) - c / 255.0; let A = p.absA.xyz; let B = p.absB.xyz;
  let aa = p.dots.x; let bb = p.dots.y; let ab = p.dots.z; let det = p.dots.w;
  let at = dot(A, t); let bt = dot(B, t);
  var a = 0.0; var b = 0.0;
  if (det > 1e-9) { a = (at * bb - bt * ab) / det; b = (bt * aa - at * ab) / det; } else if (bb > 0.0) { b = bt / bb; }
  if (a < 0.0 || a > 1.0) { a = clamp(a, 0.0, 1.0); b = select(0.0, clamp((bt - a * ab) / bb, 0.0, 1.0), bb > 0.0); }
  else if (b < 0.0 || b > 1.0) { b = clamp(b, 0.0, 1.0); a = select(0.0, clamp((at - b * ab) / aa, 0.0, 1.0), aa > 0.0); }
  return vec2<f32>(a, b);
}
@compute @workgroup_size(64)
fn cells(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let cell = id(wg, li, groups);
  if (cell >= p.cells) { return; }
  let gx = cell % p.gw; let gy = cell / p.gw;
  let x0 = gx * p.scale; let y0 = gy * p.scale; let x1 = min(x0 + p.scale, p.width); let y1 = min(y0 + p.scale, p.height);
  var sum = vec3<u32>(0u);
  for (var y = y0; y < y1; y = y + 1u) { for (var x = x0; x < x1; x = x + 1u) {
    let w = pixels[y * p.width + x];
    sum = sum + vec3<u32>(level(w & 255u), level((w >> 8u) & 255u), level((w >> 16u) & 255u));
  } }
  let count = (x1 - x0) * (y1 - y0);
  let mean = (sum + vec3<u32>(count >> 1u)) / count;
  var bits = 0u;
  if (p.look == 2u) {
    let c = duotone(vec3<f32>(mean));
    if (u32(floor(gain(c.x) * 4096.0 + 0.5)) > grain(gx, gy, p.grainA)) { bits = 1u; }
    if (u32(floor(gain(c.y) * 4096.0 + 0.5)) > grain(gx, gy, p.grainB)) { bits = bits | 2u; }
  } else {
    let dark = tables[${TABLE.dark}u + ((54u * mean.x + 183u * mean.y + 19u * mean.z + 128u) >> 8u)];
    if (p.look == 0u) { bits = select(0u, 1u, dark * 64u > tables[${TABLE.bayer}u + (gy & 7u) * 8u + (gx & 7u)] * 255u + 127u); }
    else { bits = select(0u, 1u, dark * 4096u > grain(gx, gy, p.grainA) * 255u + 127u); }
  }
  atomicStore(&work[p.base + cell], bits);
}
fn multiply(c: vec3<u32>, ink: vec3<u32>) -> vec3<u32> { return (c * ink + vec3<u32>(127u)) / 255u; }
@compute @workgroup_size(64)
fn dither(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let index = id(wg, li, groups);
  if (index >= p.count) { return; }
  let x = index % p.width; let y = index / p.width;
  let own = atomicLoad(&work[p.base + (y / p.scale) * p.gw + x / p.scale]);
  var printed = p.paper.xyz;
  if (p.look == 2u) {
    // The first ink is printed off register, as on a stencil drum.
    let sx = u32(clamp(i32(x) - p.shift.x, 0, i32(p.width) - 1)); let sy = u32(clamp(i32(y) - p.shift.y, 0, i32(p.height) - 1));
    if ((atomicLoad(&work[p.base + (sy / p.scale) * p.gw + sx / p.scale]) & 1u) != 0u) { printed = multiply(printed, p.ink.xyz); }
    if ((own & 2u) != 0u) { printed = multiply(printed, p.inkB.xyz); }
  } else if (own != 0u) { printed = p.ink.xyz; }
  pixels[index] = mixed(pixels[index], printed);
}

// Halftone: an integer summed-area table of the levelled luma (rows, then columns), then one thread per pixel for the dots.
@compute @workgroup_size(64)
fn rows(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let y = id(wg, li, groups);
  if (y >= p.height) { return; }
  var run = 0u;
  for (var x = 0u; x < p.width; x = x + 1u) { run = run + level(luma(pixels[y * p.width + x])); atomicStore(&work[p.base + (y + 1u) * p.stride + x + 1u], run); }
}
@compute @workgroup_size(64)
fn cols(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let x = id(wg, li, groups) + 1u;
  if (x > p.width) { return; }
  var run = 0u;
  for (var y = 1u; y <= p.height; y = y + 1u) { let slot = p.base + y * p.stride + x; run = run + atomicLoad(&work[slot]); atomicStore(&work[slot], run); }
}
fn sumAt(x: u32, y: u32) -> u32 { return atomicLoad(&work[p.base + y * p.stride + x]); }
@compute @workgroup_size(64)
fn halftone(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let index = id(wg, li, groups);
  if (index >= p.count) { return; }
  let x = index % p.width; let y = index / p.width;
  let c = 0.70710678118654752; let cell = f32(p.cell); let hw = cell / 2.0; let px = f32(x) + 0.5; let py = f32(y) + 0.5;
  // screen: cos, sin, 1 on the classic 45° screen, dot shape (0 round, 1 ellipse, 2 line).
  var u = 0.0; var v = 0.0; var cu = 0.0; var cv = 0.0; var cx = 0.0; var cy = 0.0;
  if (p.screen.z > 0.5) {
    // Sums before the product: a fused multiply-add would turn a dot centre of exactly 0 into ±1e-7 and grow its box a row.
    u = (px + py) * c / cell; v = (py - px) * c / cell; cu = floor(u) + 0.5; cv = floor(v) + 0.5;
    cx = (cu - cv) * c * cell; cy = (cu + cv) * c * cell;
  } else {
    let co = p.screen.x; let si = p.screen.y;
    u = (px * co + py * si) / cell; v = (py * co - px * si) / cell; cu = floor(u) + 0.5; cv = floor(v) + 0.5;
    cx = (cu * co - cv * si) * cell; cy = (cu * si + cv * co) * cell;
  }
  let w = i32(p.width); let h = i32(p.height);
  let x0 = clamp(i32(floor(cx - hw)), 0, w - 1); let y0 = clamp(i32(floor(cy - hw)), 0, h - 1);
  let x1 = max(x0 + 1, min(w, i32(ceil(cx + hw)))); let y1 = max(y0 + 1, min(h, i32(ceil(cy + hw))));
  let box = sumAt(u32(x1), u32(y1)) - sumAt(u32(x1), u32(y0)) - sumAt(u32(x0), u32(y1)) + sumAt(u32(x0), u32(y0));
  // GPU division is not correctly rounded: a white box can come out a hair over 1, and sqrt of the negative would erase the dot.
  let t = gain(clamp(1.0 - f32(box) / (f32((x1 - x0) * (y1 - y0)) * 255.0), 0.0, 1.0)); let fu = u - cu; let fv = v - cv;
  var cover = 0.0; let PI = 3.14159265358979; let shape = u32(p.screen.w); let e = ${PRINT_ELLIPSE}; let ellipse = shape == 1u;
  let area = select(PI, PI * e, ellipse);
  if (shape == 2u) { cover = (t / 2.0 - abs(fu)) * cell + 0.5; }
  else if (t <= 0.5) { let sv = select(fv, fv / e, ellipse); cover = sqrt(t / area) * cell - sqrt(fu * fu + sv * sv) * cell + 0.5; }
  else { let du = 0.5 - abs(fu); let dv = 0.5 - abs(fv); let su = select(du, du / e, ellipse); cover = 1.0 - (sqrt((1.0 - t) / area) * cell - sqrt(su * su + dv * dv) * cell + 0.5); }
  let k = i32(floor(clamp(cover, 0.0, 1.0) * 256.0 + 0.5));
  let ink = vec3<i32>(p.ink.xyz); let paper = vec3<i32>(p.paper.xyz);
  let printed = vec3<u32>(paper + (((ink - paper) * k + vec3<i32>(128)) >> vec3<u32>(8u)));
  pixels[index] = mixed(pixels[index], printed);
}
`;

const hexRgb = hex => [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
/**
 * Everything `print()` hands the shader for one frame: the 208-byte settings block, the work-buffer
 * layout and the dispatch sizes. `settings` is a `resolvePrint` result.
 */
export function gpuPrintPlan(settings, width, height) {
  const { look, scale } = settings, count = width * height;
  if (!Object.hasOwn(LOOK_CODE, look)) throw new RangeError('Floyd–Steinberg runs on the CPU; the graphics card prints riso, halftone, bayer and blue-noise.');
  const halftone = look === 'halftone', gw = Math.ceil(width / scale), gh = Math.ceil(height / scale), cells = halftone ? 0 : gw * gh, stride = width + 1;
  const base = 256, words = base + (halftone ? stride * (height + 1) : cells), grain = planPrintGrain(look, settings.seed, width, settings.misregister ?? null);
  const buffer = new ArrayBuffer(208), u = new Uint32Array(buffer), i = new Int32Array(buffer), f = new Float32Array(buffer);
  const [inkA, inkB] = look === 'riso' ? settings.inks : [settings.ink, settings.ink];
  u.set([width, height, gw, gh, LOOK_CODE[look], scale, scale * 4, Math.round(settings.amount / 100 * 256), count, cells, base, stride], 0);
  u.set(hexRgb(inkA), 12); u.set(hexRgb(settings.paper), 16); u.set(hexRgb(inkB), 20);
  for (const [n, g] of grain.grains.entries()) u.set([g.ox, g.oy, g.turn], 24 + n * 4);
  i.set(grain.shift, 32);
  // The CPU's least-squares duotone fit, with its float64 dot products handed over.
  const A = hexRgb(inkA).map(value => 1 - value / 255), B = hexRgb(inkB).map(value => 1 - value / 255), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const aa = dot(A, A), bb = dot(B, B), ab = dot(A, B);
  f.set([...A, settings.dotGain, ...B, 0, aa, bb, ab, aa * bb - ab * ab], 36);
  // The halftone screen: settings from before angle and dot existed print the classic round 45° screen.
  const angle = settings.angle ?? 45;
  f.set([...printScreen(angle), angle === 45 ? 1 : 0, Math.max(0, PRINT_DOTS.indexOf(settings.dot ?? 'round'))], 48);
  const passes = halftone ? [['histogram', count], ['rows', height], ['cols', width], ['halftone', count]] : [['histogram', count], ['cells', cells], ['dither', count]];
  return { buffer, words, base, satWords: halftone ? stride * (height + 1) : 0, passes: passes.map(([entry, threads]) => ({ entry, dispatch: gpuPixelDispatch(threads) })) };
}

/**
 * WGSL that unpacks a camera or video frame into the pixel buffer, scaled to the output size by nearest sample. `external`
 * reads a `GPUExternalTexture` (a `VideoFrame` or `<video>` imported without a copy), otherwise an RGBA8 texture.
 * Bindings 0 pixels (rgba8 as u32), 1 frame size (output then source), 2 the source.
 */
export function gpuFrameShader(external = false) {
  return /* wgsl */ `
struct Frame { width: u32, height: u32, sw: u32, sh: u32 };
@group(0) @binding(0) var<storage, read_write> pixels: array<u32>;
@group(0) @binding(1) var<uniform> f: Frame;
@group(0) @binding(2) var source: ${external ? 'texture_external' : 'texture_2d<f32>'};
@compute @workgroup_size(64)
fn unpack(@builtin(workgroup_id) wg: vec3<u32>, @builtin(local_invocation_index) li: u32, @builtin(num_workgroups) groups: vec3<u32>) {
  let index = (wg.y * groups.x + wg.x) * 64u + li;
  if (index >= f.width * f.height) { return; }
  let x = index % f.width; let y = index / f.width;
  let c = textureLoad(source, vec2<u32>(x * f.sw / f.width, y * f.sh / f.height)${external ? '' : ', 0'});
  let v = vec4<u32>(floor(clamp(c, vec4<f32>(0.0), vec4<f32>(1.0)) * 255.0 + 0.5));
  pixels[index] = v.r | (v.g << 8u) | (v.b << 16u) | (v.a << 24u);
}
`;
}
/** WGSL that draws the pixel buffer onto a WebGPU canvas: one full-screen triangle, exact bytes, premultiplied for the canvas. */
export const GPU_PRESENT_SHADER = /* wgsl */ `
struct Frame { width: u32, height: u32, sw: u32, sh: u32 };
@group(0) @binding(0) var<storage, read> pixels: array<u32>;
@group(0) @binding(1) var<uniform> f: Frame;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn fragment(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let word = pixels[u32(at.y) * f.width + u32(at.x)];
  let c = vec4<f32>(vec4<u32>(word & 255u, (word >> 8u) & 255u, (word >> 16u) & 255u, word >> 24u)) / 255.0;
  return vec4<f32>(c.rgb * c.a, c.a);
}
`;
const isExternalSource = source => (typeof globalThis.VideoFrame === 'function' && source instanceof globalThis.VideoFrame) || (typeof globalThis.HTMLVideoElement === 'function' && source instanceof globalThis.HTMLVideoElement);
/** A frame source's pixel size: `VideoFrame` display size, `<video>` intrinsic size, an image's natural size or a canvas/bitmap size. */
export function frameSourceSize(source) {
  const width = source?.displayWidth ?? source?.videoWidth ?? source?.naturalWidth ?? source?.width, height = source?.displayHeight ?? source?.videoHeight ?? source?.naturalHeight ?? source?.height;
  return { width: Number(width) || 0, height: Number(height) || 0 };
}

const STORAGE = 0x80, COPY_DST = 0x8, COPY_SRC = 0x4, MAP_READ = 0x1, UNIFORM = 0x40;
const flagsOf = name => globalThis.GPUBufferUsage?.[name];
const usage = (...names) => names.reduce((sum, [name, fallback]) => sum | (flagsOf(name) ?? fallback), 0);
const MAP = () => globalThis.GPUMapMode?.READ ?? MAP_READ;

/**
 * A processor that grades and applies LUTs on WebGPU, or on the CPU when it cannot.
 * `gpu` defaults to `navigator.gpu`; pass a `device` to share one. `fallback: false`
 * makes GPU failures throw instead of quietly switching to the CPU.
 */
export async function createGpuPixelProcessor({ gpu = globalThis.navigator?.gpu, device: given, powerPreference = 'high-performance', fallback = true, signal } = {}) {
  let device = given ?? null, printer = null, backend = 'cpu', reason = '', pipeline = null, decode = null, encode = null, pixels = null, readback = null, capacity = 0, queue = Promise.resolve(), destroyed = false;
  const luts = new WeakMap();
  const cpu = why => { if (backend === 'webgpu' || !reason) reason = why; backend = 'cpu'; };
  try {
    if (!device) {
      if (!gpu?.requestAdapter) throw new Error('This browser has no WebGPU.');
      const adapter = await gpu.requestAdapter({ powerPreference });
      if (!adapter) throw new Error('No graphics adapter was offered.');
      device = await adapter.requestDevice();
    }
    signal?.throwIfAborted?.();
    pipeline = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: GPU_PIXEL_SHADER }), entryPoint: 'main' } });
    encode = device.createBuffer({ size: ENCODE.byteLength, usage: usage(['STORAGE', STORAGE], ['COPY_DST', COPY_DST]) });
    device.queue.writeBuffer(encode, 0, ENCODE);
    decode = tableBuffer(null);
    backend = 'webgpu';
    device.lost?.then?.(info => { if (!destroyed) cpu(`The graphics device was lost${info?.message ? `: ${info.message}` : ''}.`); });
  }
  catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    if (!fallback) throw error;
    cpu(error?.message || 'WebGPU could not start.');
  }

  // Decode table (256 floats), followed by the LUT table when there is one; one buffer per LUT, kept while the LUT lives.
  function tableBuffer(lut) {
    if (lut && luts.has(lut)) return luts.get(lut);
    const data = new Float32Array(256 + (lut ? lut.table.length : 0));
    data.set(LINEAR); if (lut) data.set(lut.table, 256);
    const buffer = device.createBuffer({ size: Math.max(16, data.byteLength), usage: usage(['STORAGE', STORAGE], ['COPY_DST', COPY_DST]) });
    device.queue.writeBuffer(buffer, 0, data);
    if (lut) luts.set(lut, buffer);
    return buffer;
  }
  function grow(bytes) {
    if (bytes <= capacity) return;
    pixels?.destroy?.(); readback?.destroy?.();
    capacity = Math.ceil(bytes / 1_048_576) * 1_048_576;
    pixels = device.createBuffer({ size: capacity, usage: usage(['STORAGE', STORAGE], ['COPY_DST', COPY_DST], ['COPY_SRC', COPY_SRC]) });
    readback = device.createBuffer({ size: capacity, usage: usage(['MAP_READ', MAP_READ], ['COPY_DST', COPY_DST]) });
  }
  // One command buffer inside a validation scope; nothing awaits before the submit, so an imported video frame is still live.
  async function submit(build, message = 'The graphics card refused the pass.') {
    device.pushErrorScope?.('validation');
    const encoder = device.createCommandEncoder();
    try { build(encoder); }
    catch (error) { await device.popErrorScope?.(); throw error; }
    device.queue.submit([encoder.finish()]);
    const failure = await device.popErrorScope?.();
    if (failure) throw new Error(failure.message || message);
  }
  async function readInto(rgba, offset, bytes) {
    await readback.mapAsync(MAP(), 0, bytes);
    try { rgba.set(new Uint8Array(readback.getMappedRange(0, bytes)), offset); }
    finally { readback.unmap(); }
    return rgba;
  }
  // The grade + LUT pass over `count` pixels already in the pixel buffer; returns its settings buffer to free after the submit.
  function gradePass(encoder, width, start, count, grade, seed, lut, amount) {
    const { buffer: settings } = gpuPixelSettings({ width, start, count, grade, seed, lut, amount });
    const uniform = device.createBuffer({ size: 128, usage: usage(['UNIFORM', UNIFORM], ['COPY_DST', COPY_DST]) });
    device.queue.writeBuffer(uniform, 0, settings);
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: pixels, size: count * 4 } }, { binding: 1, resource: { buffer: uniform } }, { binding: 2, resource: { buffer: lut && amount ? tableBuffer(lut) : decode } }, { binding: 3, resource: { buffer: encode } }] });
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...gpuPixelDispatch(count)); pass.end();
    return uniform;
  }
  async function onGpu(rgba, width, start, end, grade, seed, lut, amount) {
    const count = (end - start) * width, bytes = count * 4, offset = start * width * 4;
    grow(bytes);
    device.queue.writeBuffer(pixels, 0, rgba.subarray(offset, offset + bytes));
    let uniform = null;
    try { await submit(encoder => { uniform = gradePass(encoder, width, start, count, grade, seed, lut, amount); encoder.copyBufferToBuffer(pixels, 0, readback, 0, bytes); }); }
    finally { uniform?.destroy?.(); }
    await readInto(rgba, offset, bytes);
  }

  // Print pipelines, buffers and the fixed Bayer/blue-noise tables are made on the first print.
  function printKit() {
    if (printer) return printer;
    const rw = usage(['STORAGE', STORAGE], ['COPY_DST', COPY_DST]), visibility = globalThis.GPUShaderStage?.COMPUTE ?? 4;
    const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility, buffer: { type: 'storage' } }, { binding: 1, visibility, buffer: { type: 'uniform' } }, { binding: 2, visibility, buffer: { type: 'storage' } }, { binding: 3, visibility, buffer: { type: 'read-only-storage' } }] });
    const module = device.createShaderModule({ code: GPU_PRINT_SHADER }), pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const pipelines = Object.fromEntries(['histogram', 'cells', 'dither', 'rows', 'cols', 'halftone'].map(entryPoint => [entryPoint, device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } })]));
    const tables = device.createBuffer({ size: TABLE.words * 4, usage: rw }), fixed = new Uint32Array(TABLE.words - TABLE.bayer);
    fixed.set(bayerMatrix(8), 0); fixed.set(blueNoiseMatrix(64), TABLE.noise - TABLE.bayer);
    device.queue.writeBuffer(tables, TABLE.bayer * 4, fixed);
    const counts = device.createBuffer({ size: 1024, usage: usage(['MAP_READ', MAP_READ], ['COPY_DST', COPY_DST]) });
    return printer = { layout, pipelines, tables, counts, work: null, workBytes: 0, uniform: device.createBuffer({ size: 208, usage: usage(['UNIFORM', UNIFORM], ['COPY_DST', COPY_DST]) }) };
  }
  // The print passes over a frame already in the pixel buffer. `first` adds passes before the histogram (a frame's unpack and grade);
  // `last` ends the second submit (a copy to the read-back buffer, or the canvas draw).
  async function printOnGpu(width, height, settings, first, last) {
    const kit = printKit(), plan = gpuPrintPlan(settings, width, height), bytes = width * height * 4, workBytes = Math.ceil(plan.words * 4 / 1_048_576) * 1_048_576;
    grow(bytes);
    if (workBytes > kit.workBytes) { kit.work?.destroy?.(); kit.work = device.createBuffer({ size: workBytes, usage: usage(['STORAGE', STORAGE], ['COPY_DST', COPY_DST], ['COPY_SRC', COPY_SRC]) }); kit.workBytes = workBytes; }
    device.queue.writeBuffer(kit.uniform, 0, plan.buffer);
    const group = device.createBindGroup({ layout: kit.layout, entries: [{ binding: 0, resource: { buffer: pixels, size: bytes } }, { binding: 1, resource: { buffer: kit.uniform } }, { binding: 2, resource: { buffer: kit.work, size: plan.words * 4 } }, { binding: 3, resource: { buffer: kit.tables } }] });
    const passes = (encoder, list) => { for (const { entry, dispatch } of list) { const pass = encoder.beginComputePass(); pass.setPipeline(kit.pipelines[entry]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...dispatch); pass.end(); } };
    const message = 'The graphics card refused the print pass.';
    // 1. The luma histogram comes back (1 KB) so the tone stretch uses the CPU's own table.
    await submit(encoder => { first?.(encoder); encoder.clearBuffer(kit.work, 0, 1024); passes(encoder, plan.passes.slice(0, 1)); encoder.copyBufferToBuffer(kit.work, 0, kit.counts, 0, 1024); }, message);
    await kit.counts.mapAsync(MAP(), 0, 1024);
    let histogram;
    try { histogram = new Uint32Array(kit.counts.getMappedRange(0, 1024).slice(0)); }
    finally { kit.counts.unmap(); }
    const toned = new Uint32Array(512);
    toned.set(printToneLevels(histogram, width * height), 0); toned.set(printDarkTable(settings.dotGain), 256);
    device.queue.writeBuffer(kit.tables, 0, toned);
    // 2. Cells and pixels (or the summed-area table and dots), then the frame goes back or onto the canvas.
    await submit(encoder => { if (plan.satWords) encoder.clearBuffer(kit.work, plan.base * 4, plan.satWords * 4); passes(encoder, plan.passes.slice(1)); last(encoder); }, message);
  }
  // Frame pipelines, the frame-size uniform, the copy texture and per-format canvas pipelines are made on the first frame.
  let framer = null;
  const surfaces = new WeakMap();
  function frameKit() {
    if (framer) return framer;
    const unpack = external => device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: gpuFrameShader(external) }), entryPoint: 'unpack' } });
    return framer = { unpack: { true: null, false: null, get(external) { return this[external] ??= unpack(external); } }, uniform: device.createBuffer({ size: 16, usage: usage(['UNIFORM', UNIFORM], ['COPY_DST', COPY_DST]) }), texture: null, present: new Map(), module: null };
  }
  // A `<video>` or `VideoFrame` is imported without a copy; other sources are copied on the card into a reused RGBA8 texture.
  function unpackPass(encoder, source, external, width, height, sw, sh) {
    const kit = frameKit(), pipe = kit.unpack.get(external);
    device.queue.writeBuffer(kit.uniform, 0, new Uint32Array([width, height, sw, sh]));
    let view;
    if (external) view = device.importExternalTexture({ source });
    else {
      if (!kit.texture || kit.texture.width !== sw || kit.texture.height !== sh) {
        kit.texture?.destroy?.();
        const T = globalThis.GPUTextureUsage ?? {};
        kit.texture = device.createTexture({ size: [sw, sh], format: 'rgba8unorm', usage: (T.TEXTURE_BINDING ?? 4) | (T.COPY_DST ?? 2) | (T.RENDER_ATTACHMENT ?? 16) });
      }
      device.queue.copyExternalImageToTexture({ source }, { texture: kit.texture }, [sw, sh]);
      view = kit.texture.createView();
    }
    const group = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: pixels, size: width * height * 4 } }, { binding: 1, resource: { buffer: kit.uniform } }, { binding: 2, resource: view }] });
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipe); pass.setBindGroup(0, group); pass.dispatchWorkgroups(...gpuPixelDispatch(width * height)); pass.end();
  }
  function presentPass(encoder, surface, width, height) {
    const kit = frameKit();
    let pipe = kit.present.get(surface.format);
    if (!pipe) {
      kit.module ??= device.createShaderModule({ code: GPU_PRESENT_SHADER });
      pipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: kit.module, entryPoint: 'vertex' }, fragment: { module: kit.module, entryPoint: 'fragment', targets: [{ format: surface.format }] }, primitive: { topology: 'triangle-list' } });
      kit.present.set(surface.format, pipe);
    }
    const group = device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: pixels, size: width * height * 4 } }, { binding: 1, resource: { buffer: kit.uniform } }] });
    const pass = encoder.beginRenderPass({ colorAttachments: [{ view: surface.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] });
    pass.setPipeline(pipe); pass.setBindGroup(0, group); pass.draw(3); pass.end();
  }
  // A canvas shows frames through WebGPU when it can (no read-back); a canvas that already has a 2D context gets read-back pixels.
  function surfaceOf(target, width, height) {
    if (target.width !== width) target.width = width;
    if (target.height !== height) target.height = height;
    let surface = surfaces.get(target);
    if (surface?.kind === 'webgpu' && (backend !== 'webgpu' || surface.device !== device)) throw Object.assign(new Error('This canvas is drawn by the graphics card, which is no longer in use. Pass a new canvas for the CPU frames.'), { code: 'canvas-taken' });
    if (surface) return surface;
    const context = backend === 'webgpu' ? target.getContext('webgpu') : null;
    if (context) {
      const format = (gpu ?? globalThis.navigator?.gpu)?.getPreferredCanvasFormat?.() ?? 'bgra8unorm';
      context.configure({ device, format, alphaMode: 'premultiplied' });
      surface = { kind: 'webgpu', context, format, device };
    }
    else {
      const flat = target.getContext('2d');
      if (!flat) throw Object.assign(new Error('This canvas is drawn by the graphics card, which is no longer in use. Pass a new canvas for the CPU frames.'), { code: 'canvas-taken' });
      surface = { kind: '2d', context: flat };
    }
    surfaces.set(target, surface);
    return surface;
  }
  const putFrame = (context, data, width, height) => context.putImageData(typeof ImageData === 'function' ? new ImageData(data, width, height) : { data, width, height, colorSpace: 'srgb' }, 0, 0);
  async function frameOnGpu(source, target, width, height, sw, sh, grade, seed, lut, amount, settings) {
    const bytes = width * height * 4, external = isExternalSource(source);
    grow(bytes);
    const surface = target ? surfaceOf(target, width, height) : null, printing = settings && settings.amount, onCard = printing && GPU_PRINT_LOOKS.includes(settings.look);
    const draws = surface?.kind === 'webgpu' && !(printing && !onCard);
    let uniform = null;
    const first = encoder => { unpackPass(encoder, source, external, width, height, sw, sh); if ((grade && !isIdentityGrade(grade)) || (lut && amount)) uniform = gradePass(encoder, width, 0, width * height, grade, seed, lut, amount); };
    const last = encoder => draws ? presentPass(encoder, surface, width, height) : encoder.copyBufferToBuffer(pixels, 0, readback, 0, bytes);
    try {
      if (onCard) await printOnGpu(width, height, settings, first, last);
      else await submit(encoder => { first(encoder); last(encoder); });
    }
    finally { uniform?.destroy?.(); }
    // A VideoFrame may be closed as soon as this resolves, so wait until the card has used it.
    if (draws) { if (typeof globalThis.VideoFrame === 'function' && source instanceof globalThis.VideoFrame) await device.queue.onSubmittedWorkDone?.(); return null; }
    const out = await readInto(new Uint8ClampedArray(bytes), 0, bytes);
    if (printing && !onCard) printPixels(out, width, height, settings, out);
    if (surface?.kind === 'webgpu') { device.queue.writeBuffer(pixels, 0, out); await submit(encoder => presentPass(encoder, surface, width, height)); return null; }
    if (surface) putFrame(surface.context, out, width, height);
    return target ? null : out;
  }
  function frameOnCpu(source, target, width, height, grade, seed, lut, amount, settings) {
    const surface = target ? surfaceOf(target, width, height) : null;
    let context = surface?.context;
    if (!context) {
      const scratch = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(width, height) : globalThis.document?.createElement?.('canvas');
      if (!scratch) throw new Error('Frames without a target canvas need OffscreenCanvas or a document on the CPU.');
      scratch.width = width; scratch.height = height;
      context = scratch.getContext('2d', { willReadFrequently: true });
    }
    context.imageSmoothingEnabled = false;
    context.clearRect?.(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height).data;
    if (grade && !isIdentityGrade(grade)) gradePixels(data, width, height, grade, { seed });
    if (lut && amount) applyLut(data, width, height, lut, { amount });
    if (settings && settings.amount) printPixels(data, width, height, settings, data);
    if (target) { putFrame(context, data, width, height); return null; }
    return data;
  }

  /**
   * One camera or video frame (a `VideoFrame`, `<video>`, canvas, `ImageBitmap` or image) through grade, LUT and print, onto `target`.
   * On WebGPU the frame goes source → card → canvas with no read-back (a print reads back its 1 KB histogram; Floyd–Steinberg reads the
   * frame back for the CPU). Without `target` the RGBA pixels come back. Frames queue in call order with `run` and `print`.
   */
  function frame(source, { target = null, width, height, grade = null, seed = 0, lut = null, amount = 1, print: look = null, signal: callSignal } = {}) {
    try {
      if (destroyed) throw new Error('This pixel processor was destroyed.');
      const size = frameSourceSize(source);
      if (!size.width || !size.height) throw new RangeError('The frame source has no picture yet.');
      const w = width ?? size.width, h = height ?? size.height;
      if (![w, h, size.width, size.height].every(n => Number.isInteger(n) && n >= 1 && n <= GPU_PIXEL_LIMITS.side) || w * h > GPU_PIXEL_LIMITS.pixels) throw new RangeError(`Frames are whole pixels, up to ${GPU_PIXEL_LIMITS.side} per side and 16 million in all.`);
      if (target !== null && typeof target?.getContext !== 'function') throw new TypeError('The frame target must be a canvas.');
      const resolved = grade === null ? null : resolve(grade);
      if (resolved && (!Number.isInteger(seed) || seed < 0 || seed > GRADE_LIMITS.seed)) throw new RangeError('Grade seed must be a whole number from 0 to 4294967295.');
      if (lut !== null && !isLut(lut)) throw new TypeError('Use a LUT from parseCubeLut, createLut or filmLut.');
      if (lut !== null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1)) throw new RangeError('LUT amount must be a number from 0 to 1.');
      const settings = look === null ? null : resolvePrint(typeof look === 'string' ? { look } : look);
      return enqueue(async () => {
        callSignal?.throwIfAborted?.();
        let out, used = backend;
        if (backend === 'webgpu') {
          try { out = await frameOnGpu(source, target, w, h, size.width, size.height, resolved, seed, lut, amount, settings); }
          catch (error) {
            if (!fallback || error?.code === 'canvas-taken') throw error;
            cpu(error?.message || 'The graphics card failed.');
            used = 'cpu';
          }
        }
        if (used === 'cpu') out = frameOnCpu(source, target, w, h, resolved, seed, lut, amount, settings);
        callSignal?.throwIfAborted?.();
        return Object.freeze({ backend: used, width: w, height: h, ...(target ? {} : { pixels: out }) });
      });
    }
    catch (error) { return Promise.reject(error); }
  }
  // Runs wait their turn in call order; a failed run never blocks the next.
  function enqueue(task) { const job = queue.then(task); queue = job.catch(() => {}); return job; }

  /**
   * `printPixels` in place, with the same settings and checks. Riso, halftone, Bayer and blue noise run on the graphics card;
   * Floyd–Steinberg (serial) and any failure run the CPU function.
   */
  function print(rgba, width, height, options = {}, { signal: callSignal } = {}) {
    try {
      if (destroyed) throw new Error('This pixel processor was destroyed.');
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > GPU_PIXEL_LIMITS.pixels) throw new RangeError(`Print frames are 1 to ${GPU_PIXEL_LIMITS.pixels} pixels.`);
      if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) || rgba.length !== width * height * 4) throw new TypeError('Pass RGBA buffers of width × height × 4 bytes.');
      const settings = resolvePrint(options);
      return enqueue(async () => {
        callSignal?.throwIfAborted?.();
        if (!settings.amount) return rgba;
        if (backend !== 'webgpu' || !GPU_PRINT_LOOKS.includes(settings.look)) return printPixels(rgba, width, height, settings, rgba);
        try {
          const bytes = width * height * 4;
          grow(bytes);
          device.queue.writeBuffer(pixels, 0, rgba.subarray(0, bytes));
          await printOnGpu(width, height, settings, null, encoder => encoder.copyBufferToBuffer(pixels, 0, readback, 0, bytes));
          await readInto(rgba, 0, bytes);
        }
        catch (error) {
          if (!fallback) throw error;
          cpu(error?.message || 'The graphics card failed.');
          return printPixels(rgba, width, height, settings, rgba);
        }
        callSignal?.throwIfAborted?.();
        return rgba;
      });
    }
    catch (error) { return Promise.reject(error); }
  }

  /** Grade, then LUT, in one pass: the order the image runtime uses. Bad arguments reject, like a failed run. */
  function run(...args) {
    try { return begin(...args); }
    catch (error) { return Promise.reject(error); }
  }
  function begin(rgba, width, height, { grade = null, seed = 0, lut = null, amount = 1, rows, signal: callSignal } = {}) {
    if (destroyed) return Promise.reject(new Error('This pixel processor was destroyed.'));
    const [start, end] = checkPixels(rgba, width, height, rows, grade !== null ? 'Grade' : 'LUT');
    const resolved = grade === null ? null : resolve(grade);
    if (resolved && (!Number.isInteger(seed) || seed < 0 || seed > GRADE_LIMITS.seed)) throw new RangeError('Grade seed must be a whole number from 0 to 4294967295.');
    if (lut !== null && !isLut(lut)) throw new TypeError('Use a LUT from parseCubeLut, createLut or filmLut.');
    if (lut !== null && (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 || amount > 1)) throw new RangeError('LUT amount must be a number from 0 to 1.');
    const onCpu = () => {
      if (resolved) gradePixels(rgba, width, height, resolved, { seed, rows: [start, end] });
      if (lut) applyLut(rgba, width, height, lut, { amount, rows: [start, end] });
      return rgba;
    };
    return enqueue(async () => {
      callSignal?.throwIfAborted?.();
      const idle = (!resolved || isIdentityGrade(resolved)) && !(lut && amount);
      if (idle || start === end) return rgba;
      if (backend !== 'webgpu') return onCpu();
      try { await onGpu(rgba, width, start, end, resolved, seed, lut, amount); }
      catch (error) {
        if (!fallback) throw error;
        cpu(error?.message || 'The graphics card failed.');
        return onCpu();
      }
      callSignal?.throwIfAborted?.();
      return rgba;
    });
  }

  return Object.freeze({
    get backend() { return backend; },
    get reason() { return reason; },
    run,
    gradePixels: (rgba, width, height, grade = 'original', { seed = 0, rows, signal: s } = {}) => run(rgba, width, height, { grade, seed, rows, signal: s }),
    applyLut: (rgba, width, height, lut, { amount = 1, rows, signal: s } = {}) => run(rgba, width, height, { lut, amount, rows, signal: s }),
    print,
    frame,
    /** Where a print with these settings runs now: `webgpu`, or `cpu` for Floyd–Steinberg and after a fallback. */
    printBackend: (options = {}) => backend === 'webgpu' && GPU_PRINT_LOOKS.includes(resolvePrint(options).look) ? 'webgpu' : 'cpu',
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const buffer of [pixels, readback, decode, encode, printer?.tables, printer?.counts, printer?.work, printer?.uniform, framer?.uniform, framer?.texture]) buffer?.destroy?.();
      if (!given) device?.destroy?.();
    },
  });
}
