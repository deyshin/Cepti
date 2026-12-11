/**
 * A minimal EBML reader for tests: enough to check the structure of the WebM
 * files the recorder writes. Not used by the extension.
 */

export interface EbmlNode {
  id: number;
  /** Offset of the element's first byte (its id) in the file. */
  start: number;
  /** Offset of the element's body. */
  dataStart: number;
  size: number;
  children?: EbmlNode[];
  data?: Uint8Array;
}

/** Elements that hold other elements, by id. Everything else is read as bytes. */
const MASTERS = new Set([
  0x1a45dfa3, // EBML
  0x18538067, // Segment
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0xae, // TrackEntry
  0xe0, // Video
  0x1c53bb6b, // Cues
  0xbb, // CuePoint
  0xb7, // CueTrackPositions
  0x1f43b675, // Cluster
]);

export function parseEbml(bytes: Uint8Array, start = 0, end = bytes.length): EbmlNode[] {
  const nodes: EbmlNode[] = [];
  let at = start;
  while (at < end) {
    const idLength = vintLength(bytes[at]!);
    let id = 0;
    for (let i = 0; i < idLength; i += 1) id = id * 256 + bytes[at + i]!;
    const sizeAt = at + idLength;
    const sizeLength = vintLength(bytes[sizeAt]!);
    let size = bytes[sizeAt]! & (0xff >> sizeLength);
    for (let i = 1; i < sizeLength; i += 1) size = size * 256 + bytes[sizeAt + i]!;
    const dataStart = sizeAt + sizeLength;
    if (dataStart + size > end) throw new Error(`Element 0x${id.toString(16)} at ${at} overruns its parent`);
    const node: EbmlNode = { id, start: at, dataStart, size };
    if (MASTERS.has(id)) node.children = parseEbml(bytes, dataStart, dataStart + size);
    else node.data = bytes.subarray(dataStart, dataStart + size);
    nodes.push(node);
    at = dataStart + size;
  }
  return nodes;
}

function vintLength(first: number): number {
  for (let length = 1; length <= 8; length += 1) {
    if (first & (0x80 >> (length - 1))) return length;
  }
  throw new Error('Bad variable-size integer');
}

export function child(node: EbmlNode, id: number): EbmlNode {
  const found = node.children?.find((c) => c.id === id);
  if (!found) throw new Error(`No element 0x${id.toString(16)} in 0x${node.id.toString(16)}`);
  return found;
}

export function childrenOf(node: EbmlNode, id: number): EbmlNode[] {
  return node.children?.filter((c) => c.id === id) ?? [];
}

export function uintOf(node: EbmlNode): number {
  let value = 0;
  for (const byte of node.data ?? []) value = value * 256 + byte;
  return value;
}

export function floatOf(node: EbmlNode): number {
  const data = node.data!;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getFloat64(0);
}

export function textOf(node: EbmlNode): string {
  return String.fromCharCode(...(node.data ?? []));
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
