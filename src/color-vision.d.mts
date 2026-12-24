import type { ColorInput } from './color.mjs';

/** Red-weak (protan), green-weak (deutan, the most common) or blue-weak (tritan) colour vision. */
export type ColorVisionType = 'protan' | 'deutan' | 'tritan';
export type ColorVisionGroup = 'red-green' | 'blue-yellow';
/** `severity` runs from 0 (full colour vision) to 1 (the default: the cone type is missing). */
export type ColorVisionView = { type: ColorVisionType; severity?: number };
/** Two colors that fall together under `type`; `distance` and `normal` are OKLab distances with and without it. */
export type ColorCollision = { readonly type: ColorVisionType; readonly a: number; readonly b: number; readonly colors: readonly [string, string]; readonly distance: number; readonly normal: number };
/** `collisions` need full colour vision to tell apart; `alike` pairs are close for everyone. */
export type PaletteDistinct = { readonly distinct: boolean; readonly collisions: readonly ColorCollision[]; readonly alike: readonly { readonly a: number; readonly b: number; readonly colors: readonly [string, string]; readonly distance: number }[] };
/** The worst surface per type under which a readable ink stops reading; both values are WCAG ratios. */
export type InkVision = { readonly safe: boolean; readonly lost: readonly { readonly type: ColorVisionType; readonly surface: string; readonly contrast: number; readonly normal: number }[] };

export declare const COLOR_VISION_TYPES: readonly ColorVisionType[];
/** What each type confuses, for labels. */
export declare const COLOR_VISION_GROUPS: Readonly<Record<ColorVisionType, ColorVisionGroup>>;
export declare const COLOR_VISION_LIMITS: Readonly<{ maxColors: 32; maxSurfaces: 64; minDistance: 0.05; hueDistance: 0.2 }>;
/** The Machado et al. (2009) matrix for linear RGB: nine numbers, row by row. */
export declare function colorVisionMatrix(type: ColorVisionType, severity?: number): readonly number[];
/** The same matrix as SVG `<feColorMatrix values>` text, for a live view in linear RGB. */
export declare function colorVisionFilter(type: ColorVisionType, severity?: number): string;
/** RGBA bytes as seen with this colour vision; writes into `out` (may be `pixels`) when given. */
export declare function simulateColorVision(pixels: Uint8ClampedArray | Uint8Array, options: ColorVisionView & { out?: undefined }): Uint8ClampedArray<ArrayBuffer>;
export declare function simulateColorVision<T extends Uint8ClampedArray | Uint8Array>(pixels: Uint8ClampedArray | Uint8Array, options: ColorVisionView & { out: T }): T;
/** One color as seen with this colour vision, as `#rrggbb`. */
export declare function simulateColor(color: ColorInput, options: ColorVisionView): string;
/** Which of 1–32 colors can no longer be told apart (OKLab distance below `minDistance`, default 0.05). */
export declare function checkPaletteDistinct(
    colors: ReadonlyArray<ColorInput | { readonly color: ColorInput } | { readonly hex: string }>,
    options?: { types?: readonly ColorVisionType[]; severity?: number; minDistance?: number },
): PaletteDistinct;
/** Whether an ink that reads over its surfaces keeps reading there under each type (it warns more than a sixth under `minContrast`). */
export declare function checkInkVision(
    ink: ColorInput,
    surfaces: ColorInput | ReadonlyArray<ColorInput | { readonly color: ColorInput }>,
    options?: { types?: readonly ColorVisionType[]; severity?: number; minContrast?: number; hueDistance?: number },
): InkVision;
/** One plain sentence for either result; `names` label the closest palette pair. */
export declare function describeColorVision(result: PaletteDistinct | InkVision, options?: { names?: readonly string[] }): string;
