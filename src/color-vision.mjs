/**
 * Colour-vision check: how pixels and colors look with a colour vision
 * deficiency, and which palette pairs or titles stop working then.
 *
 * The simulation is the physiologically based model of Machado, Oliveira and
 * Fernandes (IEEE TVCG 15(6), 2009): one 3 × 3 matrix per type and severity,
 * applied in linear RGB. Severities between the published tenths are
 * interpolated. It is an approximation for design checks, not a diagnosis.
 * Original code, deterministic and dependency-free; runs in Node and the browser.
 */
import { contrastRatio, formatHexColor, parseHexColor, toOklab } from './color.mjs';

export const COLOR_VISION_TYPES = Object.freeze(['protan', 'deutan', 'tritan']);
/** What each type confuses, in the words a creator knows: protan and deutan are both red-green. */
export const COLOR_VISION_GROUPS = Object.freeze({ protan: 'red-green', deutan: 'red-green', tritan: 'blue-yellow' });
export const COLOR_VISION_LIMITS = Object.freeze({ maxColors: 32, maxSurfaces: 64, minDistance: 0.05, hueDistance: 0.2 });

// The published tables, severity 0.1 to 1.0 (0 is the identity), row by row.
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const TABLES = {
  protan: [
    [0.856167, 0.182038, -0.038205, 0.029342, 0.955115, 0.015544, -0.002880, -0.001563, 1.004443],
    [0.734766, 0.334872, -0.069637, 0.051840, 0.919198, 0.028963, -0.004928, -0.004209, 1.009137],
    [0.630323, 0.465641, -0.095964, 0.069181, 0.890046, 0.040773, -0.006308, -0.007724, 1.014032],
    [0.539009, 0.579343, -0.118352, 0.082546, 0.866121, 0.051332, -0.007136, -0.011959, 1.019095],
    [0.458064, 0.679578, -0.137642, 0.092785, 0.846313, 0.060902, -0.007494, -0.016807, 1.024301],
    [0.385450, 0.769005, -0.154455, 0.100526, 0.829802, 0.069673, -0.007442, -0.022190, 1.029632],
    [0.319627, 0.849633, -0.169261, 0.106241, 0.815969, 0.077790, -0.007025, -0.028051, 1.035076],
    [0.259411, 0.923008, -0.182420, 0.110296, 0.804340, 0.085364, -0.006276, -0.034346, 1.040622],
    [0.203876, 0.990338, -0.194214, 0.112975, 0.794542, 0.092483, -0.005222, -0.041043, 1.046265],
    [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  ],
  deutan: [
    [0.866435, 0.177704, -0.044139, 0.049567, 0.939063, 0.011370, -0.003453, 0.007233, 0.996220],
    [0.760729, 0.319078, -0.079807, 0.090568, 0.889315, 0.020117, -0.006027, 0.013325, 0.992702],
    [0.675425, 0.433850, -0.109275, 0.125303, 0.847755, 0.026942, -0.007950, 0.018572, 0.989378],
    [0.605511, 0.528560, -0.134071, 0.155318, 0.812366, 0.032316, -0.009376, 0.023176, 0.986200],
    [0.547494, 0.607765, -0.155259, 0.181692, 0.781742, 0.036566, -0.010410, 0.027275, 0.983136],
    [0.498864, 0.674741, -0.173604, 0.205199, 0.754872, 0.039929, -0.011131, 0.030969, 0.980162],
    [0.457771, 0.731899, -0.189670, 0.226409, 0.731012, 0.042579, -0.011595, 0.034333, 0.977261],
    [0.422823, 0.781057, -0.203881, 0.245752, 0.709602, 0.044646, -0.011843, 0.037423, 0.974421],
    [0.392952, 0.823610, -0.216562, 0.263559, 0.690210, 0.046232, -0.011910, 0.040281, 0.971630],
    [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
  ],
  tritan: [
    [0.926670, 0.092514, -0.019184, 0.021191, 0.964503, 0.014306, 0.008437, 0.054813, 0.936750],
    [0.895720, 0.133330, -0.029050, 0.029997, 0.945400, 0.024603, 0.013027, 0.104707, 0.882266],
    [0.905871, 0.127791, -0.033662, 0.026856, 0.941251, 0.031893, 0.013410, 0.148296, 0.838294],
    [0.948035, 0.089490, -0.037526, 0.014364, 0.946792, 0.038844, 0.010853, 0.193991, 0.795156],
    [1.017277, 0.027029, -0.044306, -0.006113, 0.958479, 0.047634, 0.006379, 0.248708, 0.744913],
    [1.104996, -0.046633, -0.058363, -0.032137, 0.971635, 0.060503, 0.001336, 0.317922, 0.680742],
    [1.193214, -0.109812, -0.083402, -0.058496, 0.979410, 0.079086, -0.002346, 0.403492, 0.598854],
    [1.257728, -0.139648, -0.118081, -0.078003, 0.975409, 0.102594, -0.003316, 0.501214, 0.502102],
    [1.278864, -0.125333, -0.153531, -0.084748, 0.957674, 0.127074, -0.000989, 0.601151, 0.399838],
    [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.303900],
  ],
};

/** The 3 × 3 linear-RGB matrix (nine numbers, row by row) of a type at a severity from 0 (none) to 1 (full, the default). */
export function colorVisionMatrix(type, severity = 1) {
  if (!COLOR_VISION_TYPES.includes(type)) throw new RangeError(`Choose a colour vision type: ${COLOR_VISION_TYPES.join(', ')}.`);
  if (!Number.isFinite(severity) || severity < 0 || severity > 1) throw new RangeError('Severity must be a number from 0 to 1.');
  const at = severity * 10, low = Math.min(9, Math.floor(at)), t = at - low, table = [IDENTITY, ...TABLES[type]];
  return Object.freeze(table[low].map((value, index) => (t ? value + (table[low + 1][index] - value) * t : value)));
}

/**
 * The same matrix as the `values` of an SVG `<feColorMatrix>`, for a live view
 * that costs no pixel reads. Keep `color-interpolation-filters="linearRGB"`
 * (the SVG default) on the filter: the model is defined in linear light.
 */
export function colorVisionFilter(type, severity = 1) {
  const m = colorVisionMatrix(type, severity).map(value => Math.round(value * 1e6) / 1e6);
  return `${[0, 3, 6].map(row => `${m[row]} ${m[row + 1]} ${m[row + 2]} 0 0`).join(' ')} 0 0 0 1 0`;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, value) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
let bytes = null; // Linear light in 16 bits → sRGB byte, built on first use.
const encodeTable = () => bytes ??= Uint8Array.from({ length: 65_536 }, (_, index) => { const c = index / 65_535; return Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)); });

/**
 * RGBA pixels as someone with this type of colour vision sees them. Alpha is
 * kept. Returns new bytes, or writes into `out` (which may be `pixels` itself).
 */
export function simulateColorVision(pixels, { type, severity = 1, out } = {}) {
  const [a, b, c, d, e, f, g, h, i] = colorVisionMatrix(type, severity);
  const isBytes = value => value instanceof Uint8ClampedArray || value instanceof Uint8Array;
  if (!isBytes(pixels) || pixels.length % 4) throw new TypeError('Pass RGBA bytes, four per pixel.');
  const target = out ?? new Uint8ClampedArray(pixels.length);
  if (!isBytes(target) || target.length !== pixels.length) throw new TypeError('`out` must hold as many RGBA bytes as the pixels.');
  const table = encodeTable(), byte = value => table[value <= 0 ? 0 : value >= 1 ? 65_535 : (value * 65_535 + 0.5) | 0];
  for (let at = 0; at < pixels.length; at += 4) {
    const red = LINEAR[pixels[at]], green = LINEAR[pixels[at + 1]], blue = LINEAR[pixels[at + 2]];
    target[at] = byte(a * red + b * green + c * blue);
    target[at + 1] = byte(d * red + e * green + f * blue);
    target[at + 2] = byte(g * red + h * green + i * blue);
    target[at + 3] = pixels[at + 3];
  }
  return target;
}

const hexOf = color => formatHexColor(typeof color === 'string' ? parseHexColor(color) : color);
/** One color (hex or `[r, g, b]`) as someone with this type of colour vision sees it, as hex. */
export function simulateColor(color, { type, severity = 1 } = {}) {
  return formatHexColor([...simulateColorVision(Uint8Array.from([...parseHexColor(hexOf(color)), 255]), { type, severity })].slice(0, 3));
}

const round = value => Math.round(value * 1e4) / 1e4;
const between = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const typeList = types => {
  if (!Array.isArray(types) || !types.length || types.some(type => !COLOR_VISION_TYPES.includes(type))) throw new RangeError(`Choose colour vision types from ${COLOR_VISION_TYPES.join(', ')}.`);
  return [...new Set(types)];
};
const threshold = (value, name) => { if (!Number.isFinite(value) || value <= 0 || value > 1) throw new RangeError(`${name} must be an OKLab distance above 0, up to 1.`); return value; };
const colorOf = entry => (entry && typeof entry === 'object' && !Array.isArray(entry) ? entry.color ?? entry.hex : entry);

/**
 * Which colors can no longer be told apart. `colors` are hex strings,
 * `[r, g, b]`, or swatches with `color`/`hex`, such as `palette.colors`.
 * A pair collides under a type when its OKLab distance falls below
 * `minDistance` (default 0.05, a clear step between two swatches) although it
 * is at least that far apart with full colour vision; pairs that are close for
 * everyone go in `alike` instead. Returns frozen `{ distinct, collisions, alike }`,
 * with each collision `{ type, a, b, colors, distance, normal }` (`a` and `b`
 * are indexes into `colors`), closest first.
 */
export function checkPaletteDistinct(colors, { types = COLOR_VISION_TYPES, severity = 1, minDistance = COLOR_VISION_LIMITS.minDistance } = {}) {
  if (!Array.isArray(colors) || !colors.length || colors.length > COLOR_VISION_LIMITS.maxColors) throw new RangeError(`Check 1 to ${COLOR_VISION_LIMITS.maxColors} colors.`);
  const wanted = typeList(types), least = threshold(minDistance, 'minDistance');
  const hexes = colors.map(entry => hexOf(colorOf(entry))), normal = hexes.map(toOklab);
  const seen = wanted.map(type => hexes.map(hex => toOklab(simulateColor(hex, { type, severity }))));
  const collisions = [], alike = [];
  for (let a = 0; a < hexes.length; a++) for (let b = a + 1; b < hexes.length; b++) {
    const base = between(normal[a], normal[b]), pair = { a, b, colors: Object.freeze([hexes[a], hexes[b]]) };
    if (base < least) { alike.push(Object.freeze({ ...pair, distance: round(base) })); continue; }
    wanted.forEach((type, index) => {
      const distance = between(seen[index][a], seen[index][b]);
      if (distance < least) collisions.push(Object.freeze({ type, ...pair, distance: round(distance), normal: round(base) }));
    });
  }
  const closest = (p, q) => p.distance - q.distance || p.a - q.a || p.b - q.b;
  return Object.freeze({ distinct: !collisions.length, collisions: Object.freeze(collisions.sort(closest)), alike: Object.freeze(alike.sort(closest)) });
}

/**
 * Whether a title keeps standing out from what is behind it. `surfaces` are the
 * colors under it (hex, `[r, g, b]` or `{ color }` from `analyzeImageColors`).
 * An ink reads over a surface when it reaches `minContrast` (WCAG, default 3 for
 * large type) or, failing that, when hue alone sets it apart (a distance of
 * `hueDistance` on the OKLab a/b plane, default 0.2, about red on green). `lost` lists the types under which an ink that
 * reads over a surface with full colour vision clearly stops reading there
 * (more than a sixth under `minContrast`, so a borderline title does not warn):
 * `{ type, surface, contrast, normal }` (contrast ratios), the worst surface per
 * type. Low contrast that everyone sees is not reported here; use
 * `pickLegibleColor` for that. Returns frozen `{ safe, lost }`.
 */
export function checkInkVision(ink, surfaces, { types = COLOR_VISION_TYPES, severity = 1, minContrast = 3, hueDistance = COLOR_VISION_LIMITS.hueDistance } = {}) {
  const list = Array.isArray(surfaces) && !(surfaces.length === 3 && surfaces.every(Number.isFinite)) ? surfaces : [surfaces];
  if (!list.length || list.length > COLOR_VISION_LIMITS.maxSurfaces) throw new RangeError(`Pass between 1 and ${COLOR_VISION_LIMITS.maxSurfaces} background colors.`);
  if (!Number.isFinite(minContrast) || minContrast < 1 || minContrast > 21) throw new RangeError('minContrast must be a WCAG ratio from 1 to 21.');
  const wanted = typeList(types), apart = threshold(hueDistance, 'hueDistance'), color = hexOf(ink), under = list.map(entry => hexOf(colorOf(entry)));
  const hue = (a, b) => { const [, p, q] = toOklab(a), [, r, s] = toOklab(b); return Math.hypot(p - r, q - s); };
  const reads = (a, b, least = minContrast) => contrastRatio(a, b) >= least || hue(a, b) >= apart;
  const lost = wanted.flatMap(type => {
    const view = { type, severity }, seen = simulateColor(color, view);
    const failed = under.filter(surface => reads(color, surface)).map(surface => ({ surface, as: simulateColor(surface, view) })).filter(({ as }) => !reads(seen, as, minContrast * 5 / 6))
      .map(({ surface, as }) => ({ type, surface, contrast: round(contrastRatio(seen, as)), normal: round(contrastRatio(color, surface)) }));
    return failed.length ? [Object.freeze(failed.reduce((worst, entry) => (entry.contrast < worst.contrast ? entry : worst)))] : [];
  });
  return Object.freeze({ safe: !lost.length, lost: Object.freeze(lost) });
}

const listed = words => words.length < 3 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
const groupsOf = entries => listed(['red-green', 'blue-yellow'].filter(group => entries.some(({ type }) => COLOR_VISION_GROUPS[type] === group)));
/**
 * One plain sentence for a `checkPaletteDistinct` or `checkInkVision` result.
 * Pass the palette's `names` (same order as its colors) to name the closest pair.
 */
export function describeColorVision(result, { names } = {}) {
  if (Array.isArray(result?.collisions)) {
    if (result.distinct) return result.alike?.length ? 'No two colors here need full color vision to tell apart.' : 'These colors stay distinct with red-green and blue-yellow color blindness.';
    const [{ a, b, colors }] = result.collisions, pairs = new Set(result.collisions.map(pair => `${pair.a}-${pair.b}`)).size;
    const label = (index, hex) => names?.[index] ? `${names[index]} (${hex})` : hex;
    return `${label(a, colors[0])} and ${label(b, colors[1])} look alike with ${groupsOf(result.collisions.filter(pair => pair.a === a && pair.b === b))} color blindness${pairs > 1 ? `, and ${pairs - 1} more ${pairs === 2 ? 'pair is' : 'pairs are'} hard to tell apart` : ''}. Add a label, a pattern or a lighter and a darker shade.`;
  }
  if (Array.isArray(result?.lost)) return result.safe
    ? 'This title reads as well with red-green and blue-yellow color blindness.'
    : `This title is hard to read with ${groupsOf(result.lost)} color blindness. Try a lighter or darker ink.`;
  throw new TypeError('Pass a checkPaletteDistinct or checkInkVision result.');
}
