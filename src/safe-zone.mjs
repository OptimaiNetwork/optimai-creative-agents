/**
 * Where social apps usually draw over a picture. Original, deterministic and
 * dependency-free. The presets are cautious approximations, not any platform's
 * specification: app layouts differ by device, language and month, so look at a
 * real upload before a campaign depends on one.
 *
 * A preset is described on its own screen (9:16 or 1:1). A picture of another
 * shape is first fitted as the app would show it: letterboxed into a vertical
 * screen, or cropped to the middle in a square grid. Every rectangle returned
 * is a fraction of the picture: `{ x, y, width, height }`, each 0–1.
 */
const rect = (x, y, width, height) => Object.freeze({ x, y, width, height });
const overlay = (id, label, ...box) => Object.freeze({ id, label, ...rect(...box) });
const preset = (title, place, width, height, fit, zone, overlays) => Object.freeze({ title, place, frame: Object.freeze({ width, height }), fit, zone, overlays: Object.freeze(overlays), approximate: true });

export const SAFE_ZONE_PRESETS = Object.freeze({
  vertical: preset('Vertical video', 'a vertical video feed', 9, 16, 'contain', rect(.06, .15, .74, .48), [
    overlay('top', 'top bar', 0, 0, 1, .14), overlay('rail', 'side buttons', .82, .3, .18, .35), overlay('caption', 'caption band', 0, .65, 1, .35)]),
  story: preset('Story', 'a story', 9, 16, 'contain', rect(.06, .15, .88, .63), [
    overlay('top', 'name and progress bar', 0, 0, 1, .14), overlay('reply', 'reply bar', 0, .8, 1, .2)]),
  square: preset('Square feed', 'a square feed', 1, 1, 'cover', rect(.05, .12, .9, .76), [
    overlay('count', 'corner badge', .86, 0, .14, .1), overlay('tag', 'tag button', 0, .9, .14, .1)]),
});
/** Values of the engine-only `safeZone` setting. */
export const SAFE_ZONES = Object.freeze(['none', ...Object.keys(SAFE_ZONE_PRESETS)]);

function read(name, frame) {
  if (typeof name !== 'string' || !Object.hasOwn(SAFE_ZONE_PRESETS, name)) throw new RangeError(`Choose a safe zone preset: ${Object.keys(SAFE_ZONE_PRESETS).join(', ')}.`);
  const found = SAFE_ZONE_PRESETS[name], { width, height } = frame ?? found.frame;
  if (![width, height].every(value => Number.isFinite(value) && value > 0)) throw new RangeError('Pass the picture { width, height }.');
  // The picture's rectangle on the preset's screen; `cover` runs past the edges.
  const relative = width / height / (found.frame.width / found.frame.height), wide = found.fit === 'contain' ? relative >= 1 : relative < 1;
  const w = wide ? 1 : relative, h = wide ? 1 / relative : 1;
  return { found, shown: { x: (1 - w) / 2, y: (1 - h) / 2, width: w, height: h } };
}
/** A screen rectangle as a fraction of the picture, clipped to it, or null when they do not meet. */
function onPicture(box, shown) {
  const clip = value => Math.min(1, Math.max(0, value));
  const x = clip((box.x - shown.x) / shown.width), y = clip((box.y - shown.y) / shown.height);
  const width = clip((box.x + box.width - shown.x) / shown.width) - x, height = clip((box.y + box.height - shown.y) / shown.height) - y;
  return width > 1e-6 && height > 1e-6 ? { x, y, width, height } : null;
}

/** The part of a picture that stays clear in `name`. `frame` is the picture's `{ width, height }` (default: the preset's own shape). */
export function safeZoneRect(name, frame) {
  const { found, shown } = read(name, frame);
  return onPicture(found.zone, shown);
}

/** Layout `bounds` (canvas pixels) cut down to the clear part of a `size` canvas; `none` returns them as they are. */
export function safeZoneBounds(name, size, bounds) {
  if (name === 'none') return bounds;
  const zone = safeZoneRect(name, size), x = Math.max(bounds.x, zone.x * size.width), y = Math.max(bounds.y, zone.y * size.height);
  return { x, y, width: Math.max(1, Math.min(bounds.x + bounds.width, (zone.x + zone.width) * size.width) - x), height: Math.max(1, Math.min(bounds.y + bounds.height, (zone.y + zone.height) * size.height) - y) };
}

/** What `name` draws over (or, in a square grid, crops from) a picture: `{ id, label, x, y, width, height }` for each part that meets it. */
export function safeZoneOverlays(name, frame) {
  const { found, shown } = read(name, frame);
  const parts = found.overlays.map(part => ({ part, box: onPicture(part, shown) }));
  if (found.fit === 'cover') {
    const seen = onPicture(rect(0, 0, 1, 1), shown);
    for (const box of [rect(0, 0, 1, seen.y), rect(0, seen.y + seen.height, 1, 1 - seen.y - seen.height), rect(0, 0, seen.x, 1), rect(seen.x + seen.width, 0, 1 - seen.x - seen.width, 1)]) {
      if (box.width > 1e-6 && box.height > 1e-6) parts.push({ part: { id: 'crop', label: 'cropped edge' }, box });
    }
  }
  return parts.flatMap(({ part, box }) => box ? [{ id: part.id, label: part.label, ...box }] : []);
}

/** One plain sentence on whether `boxes` (fractions of the picture) stay clear in `name`. `subject` names them. */
export function describeSafeZone(name, boxes, { frame, subject = 'The title' } = {}) {
  const zone = safeZoneRect(name, frame), { place } = SAFE_ZONE_PRESETS[name];
  const meet = (a, b) => Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1e-6 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1e-6;
  const hit = [...new Set(safeZoneOverlays(name, frame).filter(part => boxes.some(box => meet(box, part))).map(part => part.label))];
  if (hit.length) return `${subject} would sit under the ${hit.length > 1 ? `${hit.slice(0, -1).join(', ')} and ${hit.at(-1)}` : hit[0]} in ${place}.`;
  const inside = boxes.every(box => box.x >= zone.x - 1e-6 && box.y >= zone.y - 1e-6 && box.x + box.width <= zone.x + zone.width + 1e-6 && box.y + box.height <= zone.y + zone.height + 1e-6);
  return inside ? `${subject} stays clear in ${place}.` : `${subject} is close to the edge in ${place}.`;
}
