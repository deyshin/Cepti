/**
 * Trimming a recording without decoding it.
 *
 * A recording can only start at a key frame: the frames after it are stored as
 * changes from the frames before. The encoder makes a key frame about every
 * second, so a start chosen in one-second steps moves back to the nearest key
 * frame at or before it, at most a moment earlier than asked.
 */
import type { EncodedFrame } from './webm';

export interface TrimResult {
  readonly frames: EncodedFrame[];
  /** Where the trimmed recording really starts in the original, in ms (a key frame). */
  readonly startMs: number;
  /** How long the trimmed recording is, in ms. */
  readonly durationMs: number;
}

/** Times of the key frames, in ms, in order. */
export function keyFrameTimes(frames: readonly EncodedFrame[]): number[] {
  return frames.filter((frame) => frame.key).map((frame) => frame.t);
}

/** The key frame at or before `ms`; the first key frame if there is none before. */
export function snapStart(frames: readonly EncodedFrame[], ms: number): number {
  let snapped: number | undefined;
  for (const frame of frames) {
    if (!frame.key) continue;
    if (frame.t <= ms || snapped === undefined) snapped = frame.t;
    if (frame.t >= ms) break;
  }
  return snapped ?? 0;
}

/**
 * The frames from the key frame at or before `startMs` up to `endMs`, moved so
 * the first is at zero. The frames' bytes are shared with the original.
 */
export function trimFrames(frames: readonly EncodedFrame[], startMs: number, endMs: number): TrimResult {
  const start = snapStart(frames, Math.max(0, startMs));
  const end = Math.max(endMs, start);
  const kept: EncodedFrame[] = [];
  let seenKey = false;
  for (const frame of frames) {
    if (frame.t < start) continue;
    if (frame.t > end) break;
    // A recording must open with a key frame, or nothing before the next one can be shown.
    if (!seenKey && !frame.key) continue;
    seenKey = true;
    kept.push({ t: frame.t - start, key: frame.key, data: frame.data });
  }
  const lastT = kept.length > 0 ? kept[kept.length - 1]!.t : 0;
  return { frames: kept, startMs: start, durationMs: Math.max(end - start, lastT) };
}

/** Bytes the frames take, not counting the file's own few hundred bytes. */
export function frameBytes(frames: readonly EncodedFrame[]): number {
  return frames.reduce((sum, frame) => sum + frame.data.length, 0);
}
