/**
 * A small WebM writer for one video track.
 *
 * The recorder keeps every encoded frame in memory. This module packs them into
 * a WebM file only when the requester asks for a preview or sends, and packs
 * them again after each trim. Nothing is decoded or encoded again, so a trimmed
 * file holds exactly the frames the requester saw in the preview.
 *
 * Layout: EBML header, then one Segment with Info (with the duration, so players
 * can show a time bar), Tracks, Cues (before the clusters, so a player can seek
 * without reading the whole file), and one Cluster per key frame.
 * Reference: RFC 9559 (Matroska) and the WebM container guidelines.
 */

/** One encoded video frame. */
export interface EncodedFrame {
  /** Milliseconds from the start of the recording. Never goes down. */
  readonly t: number;
  /** A key frame can be decoded on its own. Playback and trims start at one. */
  readonly key: boolean;
  readonly data: Uint8Array;
}

export interface WebmTrack {
  readonly codecId: 'V_VP8' | 'V_VP9';
  readonly width: number;
  readonly height: number;
}

export interface WebmOptions {
  readonly track: WebmTrack;
  /** Length of the recording in milliseconds; at least the last frame's time. */
  readonly durationMs: number;
  /** Names the program that wrote the file. */
  readonly app: string;
}

/** The Matroska element ids this writer uses. */
export const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  Info: 0x1549a966,
  TimestampScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
  Cluster: 0x1f43b675,
  Timestamp: 0xe7,
  SimpleBlock: 0xa3,
} as const;

/** A block of a SimpleBlock's time is a signed 16-bit offset from its cluster. */
const MAX_BLOCK_OFFSET_MS = 32767;
/** CueClusterPosition is written with a fixed width so the Cues' size is known before the clusters are laid out. */
const POSITION_WIDTH = 8;
const TRACK_NUMBER = 1;
const MEDIA_TYPE = 'video/webm';

/** Bytes of an element: its id, its size, then its body. */
interface Chunk {
  readonly size: number;
  readonly parts: readonly Uint8Array[];
}

/** Packs the frames into a WebM file. The frames' bytes are shared, not copied. */
export function muxWebm(frames: readonly EncodedFrame[], options: WebmOptions): Blob {
  return new Blob(muxWebmParts(frames, options) as BlobPart[], { type: MEDIA_TYPE });
}

/** The file as a list of byte runs, in order. `muxWebm` wraps them in a Blob. */
export function muxWebmParts(frames: readonly EncodedFrame[], options: WebmOptions): Uint8Array[] {
  checkFrames(frames);
  const { track, app } = options;
  const lastT = frames.length > 0 ? frames[frames.length - 1]!.t : 0;
  const durationMs = Math.max(options.durationMs, lastT);

  const header = element(ID.EBML, [
    uintEl(ID.EBMLVersion, 1),
    uintEl(ID.EBMLReadVersion, 1),
    uintEl(ID.EBMLMaxIDLength, 4),
    uintEl(ID.EBMLMaxSizeLength, 8),
    stringEl(ID.DocType, 'webm'),
    uintEl(ID.DocTypeVersion, 4),
    uintEl(ID.DocTypeReadVersion, 2),
  ]);

  const info = element(ID.Info, [
    uintEl(ID.TimestampScale, 1_000_000), // one tick is one millisecond
    stringEl(ID.MuxingApp, app),
    stringEl(ID.WritingApp, app),
    floatEl(ID.Duration, durationMs),
  ]);

  const tracks = element(ID.Tracks, [
    element(ID.TrackEntry, [
      uintEl(ID.TrackNumber, TRACK_NUMBER),
      uintEl(ID.TrackUID, TRACK_NUMBER),
      uintEl(ID.TrackType, 1), // video
      uintEl(ID.FlagLacing, 0),
      stringEl(ID.CodecID, track.codecId),
      element(ID.Video, [uintEl(ID.PixelWidth, track.width), uintEl(ID.PixelHeight, track.height)]),
    ]),
  ]);

  const clusters = groupClusters(frames).map((group) => ({
    start: group[0]!.t,
    key: group[0]!.key,
    chunk: clusterChunk(group),
  }));

  // Cue points name clusters by their position after the Segment's own header.
  // The Cues come first, so their size must be known before positions are: the
  // positions use a fixed width, and the times are known already.
  const cued = clusters.filter((cluster) => cluster.key);
  const cuesSize = cued.length > 0 ? element(ID.Cues, cued.map((c) => cuePoint(c.start, 0))).size : 0;
  let position = info.size + tracks.size + cuesSize;
  const positions = new Map<number, number>();
  clusters.forEach((cluster, index) => {
    positions.set(index, position);
    position += cluster.chunk.size;
  });
  const cues =
    cued.length > 0
      ? [element(ID.Cues, clusters.flatMap((c, i) => (c.key ? [cuePoint(c.start, positions.get(i)!)] : [])))]
      : [];

  const segment = element(ID.Segment, [info, tracks, ...cues, ...clusters.map((c) => c.chunk)]);
  return [...header.parts, ...segment.parts];
}

/** Rejects frames a WebM file cannot hold in this order. */
function checkFrames(frames: readonly EncodedFrame[]): void {
  let previous = -Infinity;
  for (const frame of frames) {
    if (!Number.isFinite(frame.t) || frame.t < 0) throw new RangeError('A frame time must be zero or more.');
    if (frame.t < previous) throw new RangeError('Frame times must not go down.');
    previous = frame.t;
  }
}

/** A new cluster at each key frame, and whenever a block would sit too far from its cluster's start. */
function groupClusters(frames: readonly EncodedFrame[]): EncodedFrame[][] {
  const groups: EncodedFrame[][] = [];
  let current: EncodedFrame[] = [];
  for (const frame of frames) {
    const start = current[0]?.t;
    const tooFar = start !== undefined && Math.round(frame.t) - Math.round(start) > MAX_BLOCK_OFFSET_MS;
    if (current.length > 0 && (frame.key || tooFar)) {
      groups.push(current);
      current = [];
    }
    current.push(frame);
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function clusterChunk(frames: readonly EncodedFrame[]): Chunk {
  const start = Math.round(frames[0]!.t);
  return element(ID.Cluster, [
    uintEl(ID.Timestamp, start),
    ...frames.map((frame) => simpleBlock(Math.round(frame.t) - start, frame)),
  ]);
}

function simpleBlock(offset: number, frame: EncodedFrame): Chunk {
  const head = new Uint8Array(4);
  head[0] = 0x80 | TRACK_NUMBER; // track number as a one-byte variable-size integer
  new DataView(head.buffer).setInt16(1, offset);
  head[3] = frame.key ? 0x80 : 0x00;
  return element(ID.SimpleBlock, [{ size: head.length + frame.data.length, parts: [head, frame.data] }]);
}

function cuePoint(time: number, position: number): Chunk {
  return element(ID.CuePoint, [
    uintEl(ID.CueTime, Math.round(time)),
    element(ID.CueTrackPositions, [
      uintEl(ID.CueTrack, TRACK_NUMBER),
      uintEl(ID.CueClusterPosition, position, POSITION_WIDTH),
    ]),
  ]);
}

// ── EBML encoding ──────────────────────────────────────────────────────────

function element(id: number, body: readonly Chunk[]): Chunk {
  const bodySize = body.reduce((sum, chunk) => sum + chunk.size, 0);
  const head = concat([idBytes(id), sizeBytes(bodySize)]);
  return { size: head.length + bodySize, parts: [head, ...body.flatMap((chunk) => chunk.parts)] };
}

function leaf(id: number, data: Uint8Array): Chunk {
  return element(id, [{ size: data.length, parts: [data] }]);
}

function uintEl(id: number, value: number, width?: number): Chunk {
  return leaf(id, uintBytes(value, width));
}

function floatEl(id: number, value: number): Chunk {
  const data = new Uint8Array(8);
  new DataView(data.buffer).setFloat64(0, value);
  return leaf(id, data);
}

function stringEl(id: number, value: string): Chunk {
  // Matroska's string type is ASCII. Anything else becomes a question mark.
  const data = Uint8Array.from(value, (char) => {
    const code = char.charCodeAt(0);
    return code >= 0x20 && code < 0x7f ? code : 0x3f;
  });
  return leaf(id, data);
}

/** An element id is written as is: its first byte already says how long it is. */
export function idBytes(id: number): Uint8Array {
  const length = id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1;
  return bigEndian(id, length);
}

/** A size as an EBML variable-size integer, as short as it can be. All ones is reserved for "unknown". */
export function sizeBytes(size: number): Uint8Array {
  if (!Number.isSafeInteger(size) || size < 0) throw new RangeError(`Bad element size: ${size}`);
  let width = 1;
  while (size >= 2 ** (7 * width) - 1) {
    width += 1;
    if (width > 8) throw new RangeError(`Element too large: ${size}`);
  }
  const out = bigEndian(size, width);
  out[0]! |= 0x80 >> (width - 1);
  return out;
}

/** An unsigned integer in as few bytes as it needs (at least one), or in exactly `width` bytes. */
export function uintBytes(value: number, width?: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`Bad unsigned integer: ${value}`);
  let length = width ?? 1;
  if (width === undefined) while (value >= 2 ** (8 * length)) length += 1;
  else if (value >= 2 ** (8 * width)) throw new RangeError(`${value} does not fit in ${width} bytes`);
  return bigEndian(value, length);
}

function bigEndian(value: number, length: number): Uint8Array {
  const out = new Uint8Array(length);
  let rest = value;
  for (let i = length - 1; i >= 0; i -= 1) {
    out[i] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  return out;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
