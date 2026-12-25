import assert from 'node:assert/strict';
import test from 'node:test';
import { SAFE_ZONE_PRESETS, SAFE_ZONES, describeSafeZone, safeZoneBounds, safeZoneOverlays, safeZoneRect } from '../src/safe-zone.mjs';
import { checkSafeZone } from '../src/verify.mjs';

const names = Object.keys(SAFE_ZONE_PRESETS);
const close = (a, b) => { for (const key of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(a[key] - b[key]) < 1e-9, `${key}: ${a[key]} is ${b[key]}`); };
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

test('presets are frozen, marked approximate, and each clear zone meets none of its overlays at any shape', () => {
  assert.deepEqual(SAFE_ZONES, ['none', ...names]);
  for (const name of names) {
    const preset = SAFE_ZONE_PRESETS[name];
    assert.equal(preset.approximate, true); assert.ok(Object.isFrozen(preset) && Object.isFrozen(preset.zone) && Object.isFrozen(preset.overlays[0]));
    close(safeZoneRect(name), preset.zone);
    for (const frame of [undefined, ...[[9, 16], [1, 1], [4, 5], [16, 9], [1, 20], [20, 1]].map(([width, height]) => ({ width, height }))]) {
      const zone = safeZoneRect(name, frame);
      assert.ok(zone.x >= 0 && zone.y >= 0 && zone.x + zone.width <= 1 + 1e-9 && zone.y + zone.height <= 1 + 1e-9 && zone.width > 0 && zone.height > 0, `${name} leaves room at ${JSON.stringify(frame)}`);
      if (!frame || Math.max(frame.width / frame.height, frame.height / frame.width) < 2) assert.ok(zone.width > .3 && zone.height > .3, 'Every artboard shape keeps a usable area.');
      for (const part of safeZoneOverlays(name, frame)) assert.ok(overlap(zone, part) < 1e-9, `${name} ${part.id} stays out of the zone`);
    }
  }
  assert.throws(() => safeZoneRect('billboard'), /preset/); assert.throws(() => safeZoneRect('toString'), /preset/);
  assert.throws(() => safeZoneRect('story', { width: 0, height: 5 }), /picture/);
});

test('a picture of another shape is letterboxed in a vertical screen and cropped in a square grid', () => {
  // 16:9 on a 9:16 screen covers y 0.342–0.658, so the bars and the caption band all but miss it; the side buttons stay.
  const wide = safeZoneOverlays('vertical', { width: 1600, height: 900 });
  assert.deepEqual(wide.map(part => part.id), ['rail', 'caption']);
  assert.ok(wide[1].height < .03);
  // 9:16 in a square grid shows its middle 56.25%.
  const crops = safeZoneOverlays('square', { width: 900, height: 1600 }).filter(part => part.id === 'crop');
  assert.equal(crops.length, 2);
  close(crops[0], { x: 0, y: 0, width: 1, height: .21875 }); close(crops[1], { x: 0, y: .78125, width: 1, height: .21875 });
  assert.equal(safeZoneOverlays('square', { width: 500, height: 500 }).some(part => part.id === 'crop'), false);
});

test('checkSafeZone takes a preset for a picture size, and the sentence says what covers the title', () => {
  const frame = { width: 1080, height: 1920 }, low = { x: .1, y: .7, width: .6, height: .1 }, clear = { x: .1, y: .4, width: .6, height: .1 };
  assert.equal(checkSafeZone([low]).pass, true, 'The plain 5% inset cannot see a caption band.');
  assert.equal(checkSafeZone([low], { preset: 'vertical', frame }).pass, false);
  assert.equal(checkSafeZone([clear], { preset: 'vertical' }).pass, true);
  for (const name of names) assert.equal(checkSafeZone([safeZoneRect(name, { width: 1200, height: 1500 })], { preset: name, frame: { width: 1200, height: 1500 } }).pass, true, 'Filling the zone exactly passes.');
  assert.throws(() => checkSafeZone([low], { preset: 'vertical', zone: clear }), /not both/);
  assert.throws(() => checkSafeZone([low], { preset: 'nope' }), /preset/);
  assert.equal(describeSafeZone('vertical', [low], { frame }), 'The title would sit under the caption band in a vertical video feed.');
  assert.equal(describeSafeZone('vertical', [{ x: .5, y: .6, width: .45, height: .2 }], { subject: 'Your logo' }), 'Your logo would sit under the side buttons and caption band in a vertical video feed.');
  assert.equal(describeSafeZone('vertical', [clear], { frame }), 'The title stays clear in a vertical video feed.');
  assert.equal(describeSafeZone('story', [{ x: 0, y: .3, width: .5, height: .1 }]), 'The title is close to the edge in a story.');
});

test('layout bounds are cut down to the clear part, and none leaves them alone', () => {
  const size = { width: 1000, height: 1600 }, bounds = { x: 80, y: 160, width: 840, height: 1248 };
  assert.equal(safeZoneBounds('none', size, bounds), bounds);
  const cut = safeZoneBounds('story', size, bounds), zone = safeZoneRect('story', size);
  assert.ok(cut.x >= bounds.x && cut.y >= bounds.y && cut.y + cut.height <= (zone.y + zone.height) * size.height + 1e-6 && cut.x + cut.width <= bounds.x + bounds.width);
});
