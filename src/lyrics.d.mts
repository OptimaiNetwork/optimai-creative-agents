import type { BeatFrame } from './beat-tracker.mjs';
import type { MeasureText } from './typeset.mjs';
import type { Rect, TextScrim } from './text-placement.mjs';

export declare const LYRICS_LIMITS: Readonly<{ bytes: 262144; cues: 2000; characters: 240; seconds: 21600; offset: 10; hold: 8 }>;
export type LyricsErrorCode = 'empty' | 'too-large' | 'encoding' | 'unknown-format' | 'untimed' | 'bad-time' | 'too-long' | 'too-many';
export declare class LyricsError extends Error { code: LyricsErrorCode; /** Line of the file, from 1. */ line: number | null }
/** Seconds. `times` has one start per word when the file gives them. */
export type LyricsCue = Readonly<{ start: number; end: number; text: string; times: readonly number[] | null }>;
export type Lyrics = Readonly<{ format: 'lrc' | 'srt'; title: string; artist: string; cues: readonly LyricsCue[] }>;
/** Read an .lrc (word times too) or .srt file, strictly: throws a LyricsError naming the line it cannot read. */
export declare function parseLyrics(input: string | ArrayBuffer | ArrayBufferView, options?: { format?: 'lrc' | 'srt' }): Lyrics;
/** "24 lines, 0:12 to 3:05.", plus how many start after a song of `duration` seconds ends. */
export declare function describeLyrics(lyrics: Lyrics, options?: { duration?: number; offset?: number }): string;

export type LyricsFrame = Readonly<{
  /** Null while only the panel shows, just before or after a line. */
  cue: LyricsCue | null; index: number;
  /** How lit each word is, 0–1. */
  words: readonly number[];
  /** The word lit last, or -1. */
  current: number; alpha: number; panel: number;
}>;
export type LyricsTrack = {
  /** The words at a playback time in seconds; null when nothing shows. Call in playback order; a seek catches up. */
  at(seconds: number, beat?: Pick<BeatFrame, 'beat' | 'locked' | 'bpm'> | null): LyricsFrame | null;
  reset(): void;
  /** Show whole lines at once. */
  reducedMotion: boolean;
  readonly lines: number;
  /** Lines with no room left on screen. */
  readonly skipped: number;
};
/** Words that light on the beat, at most three steps and three lines a second. `offset` (seconds, ±10): positive is later. */
export declare function createLyricsTrack(lyrics: Lyrics, options?: { offset?: number; reducedMotion?: boolean }): LyricsTrack;

export type CaptionLayout = Rect & {
  lines: string[];
  /** Every drawn piece: left `x`, baseline `y`, and the index of its word. */
  words: { text: string; word: number; x: number; y: number; width: number }[];
  fontSize: number; lineHeight: number; ink: string; scrim: TextScrim | null; rtl: boolean; fits: boolean;
};
/** Balanced lines centred in `box`, with an ink (and scrim if needed) at `minContrast` (default 4.5) over every surface. */
export declare function layoutCaption(text: string, options: { measure: MeasureText; box: Rect; maxSize: number; minSize?: number; surfaces?: string[]; prefer?: string[]; minContrast?: number }): CaptionLayout;
/** Where Sound Canvas sets its words in a frame. */
export declare function lyricsBox(width: number, height: number): Rect;
/** Draw a track's frame. `pulse` swells the current word and never changes brightness. */
export declare function drawLyrics(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, frame: LyricsFrame | null, options: { width: number; height: number; pulse?: number; surfaces?: string[]; font?: (size: number) => string }): void;
