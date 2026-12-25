export type SafeZonePreset = 'vertical' | 'story' | 'square';
/** The engine-only `safeZone` setting of Poster Lab, Letter Pose and Title Frame. */
export type SafeZone = 'none' | SafeZonePreset;
/** Fractions (0–1) of a picture. */
export type SafeZoneRect = { x: number; y: number; width: number; height: number };
export type SafeZoneOverlay = SafeZoneRect & { id: string; label: string };
type Frame = { width: number; height: number };
/** Cautious approximations of where apps draw over a picture, on the preset's own screen; not any platform's specification. */
export declare const SAFE_ZONE_PRESETS: Readonly<Record<SafeZonePreset, Readonly<{
  title: string; place: string; frame: Readonly<Frame>;
  /** How another shape is shown: letterboxed (`contain`) or cropped to the middle (`cover`). */
  fit: 'contain' | 'cover';
  zone: Readonly<SafeZoneRect>; overlays: readonly Readonly<SafeZoneOverlay>[]; approximate: true;
}>>>;
export declare const SAFE_ZONES: readonly SafeZone[];
/** The part of a picture that stays clear; `frame` is the picture's size (default: the preset's own shape). */
export declare function safeZoneRect(name: SafeZonePreset, frame?: Frame): SafeZoneRect;
/** Layout bounds in canvas pixels cut down to the clear part of a canvas; `none` leaves them alone. */
export declare function safeZoneBounds(name: SafeZone, size: Frame, bounds: SafeZoneRect): SafeZoneRect;
/** What the app draws over, or crops from, a picture. */
export declare function safeZoneOverlays(name: SafeZonePreset, frame?: Frame): SafeZoneOverlay[];
/** One sentence: what `boxes` would sit under, or that they stay clear. `subject` defaults to "The title". */
export declare function describeSafeZone(name: SafeZonePreset, boxes: SafeZoneRect[], options?: { frame?: Frame; subject?: string }): string;
