import { afterEach, describe, expect, it } from 'vitest';
import { FrameRecorder, codecIdFor, fitSize, type EncoderSettings } from '@/capture/encoder';
import { firstFrame, frameReader, nextFrame } from '@/capture/tab-stream';
import { frameBytes, keyFrameTimes, snapStart, trimFrames } from '@/capture/trim';
import { ID, idBytes, muxWebm, muxWebmParts, sizeBytes, uintBytes, type EncodedFrame } from '@/capture/webm';
import { child, childrenOf, concatBytes, floatOf, parseEbml, textOf, uintOf, type EbmlNode } from './helpers/ebml';

const track = { codecId: 'V_VP8', width: 320, height: 180 } as const;

function frame(t: number, key: boolean, size = 10, fill = t % 251): EncodedFrame {
  return { t, key, data: new Uint8Array(size).fill(fill) };
}

function parse(frames: EncodedFrame[], durationMs: number): { root: EbmlNode[]; bytes: Uint8Array } {
  const bytes = concatBytes(muxWebmParts(frames, { track, durationMs, app: 'test' }));
  return { root: parseEbml(bytes), bytes };
}

/** Each SimpleBlock as [cluster time + offset, key, data]. */
function blocks(segment: EbmlNode): { t: number; key: boolean; data: Uint8Array }[] {
  return childrenOf(segment, ID.Cluster).flatMap((cluster) => {
    const start = uintOf(child(cluster, ID.Timestamp));
    return childrenOf(cluster, ID.SimpleBlock).map((block) => {
      const data = block.data!;
      expect(data[0]).toBe(0x81); // track 1
      const offset = new DataView(data.buffer, data.byteOffset + 1, 2).getInt16(0);
      return { t: start + offset, key: (data[3]! & 0x80) !== 0, data: data.subarray(4) };
    });
  });
}

describe('EBML numbers', () => {
  it('writes sizes as short as they can be, never all ones', () => {
    expect([...sizeBytes(0)]).toEqual([0x80]);
    expect([...sizeBytes(126)]).toEqual([0xfe]);
    expect([...sizeBytes(127)]).toEqual([0x40, 0x7f]); // 0xff would mean "unknown size"
    expect([...sizeBytes(16382)]).toEqual([0x7f, 0xfe]);
    expect([...sizeBytes(16383)]).toEqual([0x20, 0x3f, 0xff]);
    expect(sizeBytes(100_000_000).length).toBe(4);
    expect(() => sizeBytes(-1)).toThrow(RangeError);
  });

  it('writes unsigned integers in as few bytes as they need, or in a fixed width', () => {
    expect([...uintBytes(0)]).toEqual([0]);
    expect([...uintBytes(255)]).toEqual([0xff]);
    expect([...uintBytes(256)]).toEqual([1, 0]);
    expect([...uintBytes(5, 8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 5]);
    expect(() => uintBytes(256, 1)).toThrow(RangeError);
  });

  it('writes ids as they are', () => {
    expect([...idBytes(ID.EBML)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect([...idBytes(ID.TimestampScale)]).toEqual([0x2a, 0xd7, 0xb1]);
    expect([...idBytes(ID.DocType)]).toEqual([0x42, 0x82]);
    expect([...idBytes(ID.SimpleBlock)]).toEqual([0xa3]);
  });
});

describe('WebM writer', () => {
  it('writes a WebM header, track, duration and cues', () => {
    const frames = [frame(0, true), frame(66, false), frame(133, false), frame(1000, true), frame(1066, false)];
    const { root } = parse(frames, 1100);
    expect(root.map((n) => n.id)).toEqual([ID.EBML, ID.Segment]);

    const header = root[0]!;
    expect(textOf(child(header, ID.DocType))).toBe('webm');
    expect(uintOf(child(header, ID.DocTypeReadVersion))).toBe(2);

    const segment = root[1]!;
    expect(segment.children!.map((n) => n.id)).toEqual([ID.Info, ID.Tracks, ID.Cues, ID.Cluster, ID.Cluster]);

    const info = child(segment, ID.Info);
    expect(uintOf(child(info, ID.TimestampScale))).toBe(1_000_000);
    expect(floatOf(child(info, ID.Duration))).toBe(1100);
    expect(textOf(child(info, ID.MuxingApp))).toBe('test');

    const entry = child(child(segment, ID.Tracks), ID.TrackEntry);
    expect(textOf(child(entry, ID.CodecID))).toBe('V_VP8');
    expect(uintOf(child(entry, ID.TrackType))).toBe(1);
    const video = child(entry, ID.Video);
    expect(uintOf(child(video, ID.PixelWidth))).toBe(320);
    expect(uintOf(child(video, ID.PixelHeight))).toBe(180);
  });

  it('starts a cluster at each key frame and points a cue at each one', () => {
    const frames = [frame(0, true), frame(66, false), frame(1000, true), frame(1066, false), frame(2000, true)];
    const { root } = parse(frames, 2100);
    const segment = root[1]!;
    const clusters = childrenOf(segment, ID.Cluster);
    expect(clusters.map((c) => uintOf(child(c, ID.Timestamp)))).toEqual([0, 1000, 2000]);

    const cues = childrenOf(child(segment, ID.Cues), ID.CuePoint);
    expect(cues.map((c) => uintOf(child(c, ID.CueTime)))).toEqual([0, 1000, 2000]);
    cues.forEach((cue, index) => {
      const position = uintOf(child(child(cue, ID.CueTrackPositions), ID.CueClusterPosition));
      // Positions count from the first byte after the Segment's own id and size.
      expect(segment.dataStart + position).toBe(clusters[index]!.start);
    });
  });

  it('keeps every frame, its time, its key flag and its bytes', () => {
    const frames = [frame(0, true, 300), frame(70, false, 20), frame(140, false, 5000), frame(990, true, 1)];
    const { root } = parse(frames, 1000);
    const read = blocks(root[1]!);
    expect(read.map((b) => [b.t, b.key, b.data.length])).toEqual(frames.map((f) => [f.t, f.key, f.data.length]));
    read.forEach((b, i) => expect([...b.data]).toEqual([...frames[i]!.data]));
  });

  it('starts a new cluster when a block would sit too far from its cluster', () => {
    const frames = [frame(0, true), frame(30_000, false), frame(40_000, false)];
    const { root } = parse(frames, 40_000);
    const clusters = childrenOf(root[1]!, ID.Cluster);
    expect(clusters.map((c) => uintOf(child(c, ID.Timestamp)))).toEqual([0, 40_000]);
    // Only clusters that open with a key frame are cued.
    expect(childrenOf(child(root[1]!, ID.Cues), ID.CuePoint)).toHaveLength(1);
    expect(blocks(root[1]!).map((b) => b.t)).toEqual([0, 30_000, 40_000]);
  });

  it('shares the frame bytes instead of copying them', () => {
    const frames = [frame(0, true, 1000)];
    const parts = muxWebmParts(frames, { track, durationMs: 100, app: 'test' });
    expect(parts).toContain(frames[0]!.data);
  });

  it('refuses frames whose times go down', () => {
    expect(() => muxWebmParts([frame(10, true), frame(5, false)], { track, durationMs: 10, app: 'x' })).toThrow(RangeError);
  });

  it('writes an empty recording that still parses', () => {
    const { root } = parse([], 0);
    expect(root[1]!.children!.map((n) => n.id)).toEqual([ID.Info, ID.Tracks]);
  });

  it('makes a WebM blob', () => {
    const blob = muxWebm([frame(0, true)], { track, durationMs: 10, app: 'test' });
    expect(blob.type).toBe('video/webm');
  });
});

describe('trimming', () => {
  const frames = [
    frame(0, true),
    frame(400, false),
    frame(1000, true),
    frame(1500, false),
    frame(2000, true),
    frame(2600, false),
    frame(3000, true),
  ];

  it('lists the key frames', () => {
    expect(keyFrameTimes(frames)).toEqual([0, 1000, 2000, 3000]);
  });

  it('moves a start back to the key frame at or before it', () => {
    expect(snapStart(frames, 0)).toBe(0);
    expect(snapStart(frames, 999)).toBe(0);
    expect(snapStart(frames, 1000)).toBe(1000);
    expect(snapStart(frames, 2500)).toBe(2000);
    expect(snapStart(frames, 9000)).toBe(3000);
  });

  it('keeps the frames between start and end, moved to start at zero', () => {
    const result = trimFrames(frames, 1200, 2700);
    expect(result.startMs).toBe(1000);
    expect(result.durationMs).toBe(1700);
    expect(result.frames.map((f) => [f.t, f.key])).toEqual([
      [0, true],
      [500, false],
      [1000, true],
      [1600, false],
    ]);
    expect(result.frames[0]!.data).toBe(frames[2]!.data);
  });

  it('never opens with a frame that needs the frames before it', () => {
    const noKeyFirst = [frame(0, false), frame(100, false), frame(200, true), frame(300, false)];
    const result = trimFrames(noKeyFirst, 0, 1000);
    expect(result.frames.map((f) => f.t)).toEqual([0, 100]);
    expect(result.frames[0]!.key).toBe(true);
  });

  it('counts the bytes', () => {
    expect(frameBytes(frames)).toBe(70);
  });
});

describe('encoder helpers', () => {
  it('fits the size inside the limits, in even numbers, keeping its shape', () => {
    expect(fitSize(1280, 720, 1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(fitSize(3840, 2160, 1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(fitSize(1001, 3001, 1920, 1080)).toEqual({ width: 360, height: 1080 });
    expect(fitSize(1, 1, 1920, 1080)).toEqual({ width: 2, height: 2 });
  });

  it('knows which codecs fit a WebM file', () => {
    expect(codecIdFor('vp8')).toBe('V_VP8');
    expect(codecIdFor('vp09.00.10.08')).toBe('V_VP9');
    expect(codecIdFor('avc1.42001f')).toBeNull();
    expect(codecIdFor('av01.0.04M.08')).toBeNull();
  });
});

// ── Real encoding: the browser's own encoder, our file, the browser's own player ──

const settings: EncoderSettings = {
  maxSeconds: 180,
  maxBytes: 50_000_000,
  maxWidth: 640,
  maxHeight: 360,
  frameRate: 15,
  keyFrameSeconds: 1000, // no key frames from the clock; tests that want them set this
  bitrate: 500_000,
  codecs: ['vp8', 'vp09.00.10.08'],
};

const COLORS: [number, number, number][] = [
  [220, 30, 30],
  [30, 200, 30],
  [30, 30, 220],
  [230, 230, 40],
  [40, 220, 230],
];

function coloredFrame(color: [number, number, number], width = 640, height = 360): VideoFrame {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d')!;
  context.fillStyle = `rgb(${color.join(',')})`;
  context.fillRect(0, 0, width, height);
  return new VideoFrame(canvas, { timestamp: 0 });
}

class FakeClock {
  ms = 1000;
  now = () => this.ms;
}

const videos: HTMLVideoElement[] = [];
afterEach(() => {
  for (const video of videos.splice(0)) {
    URL.revokeObjectURL(video.src);
    video.remove();
  }
});

async function load(blob: Blob): Promise<HTMLVideoElement> {
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  videos.push(video);
  document.body.append(video);
  const ready = new Promise<void>((resolve, reject) => {
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error(`video error ${video.error?.code}: ${video.error?.message}`)), {
      once: true,
    });
  });
  video.src = URL.createObjectURL(blob);
  await ready;
  return video;
}

async function colorAt(video: HTMLVideoElement, seconds: number): Promise<[number, number, number]> {
  // Wait for the seek and for the new frame to be shown: right after 'seeked'
  // a busy browser can still be showing the old one.
  const shown = new Promise<void>((resolve) => {
    video.requestVideoFrameCallback(() => resolve());
    setTimeout(resolve, 1000);
  });
  await new Promise<void>((resolve) => {
    video.addEventListener('seeked', () => resolve(), { once: true });
    video.currentTime = seconds;
  });
  await shown;
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 16;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(video, 0, 0, 16, 16);
  const [r, g, b] = context.getImageData(8, 8, 1, 1).data;
  return [r!, g!, b!];
}

/** True if, of all the test colors, `actual` is closest to `expected` (video changes colors a little). */
function near(actual: [number, number, number], expected: [number, number, number]): boolean {
  const distance = (color: [number, number, number]) => color.reduce((sum, value, i) => sum + (value - actual[i]!) ** 2, 0);
  const closest = COLORS.reduce((best, color) => (distance(color) < distance(best) ? color : best));
  return closest === expected;
}

/** Five colors, one second each, as a recording with a key frame every second. */
async function recordColors(clock: FakeClock): Promise<Awaited<ReturnType<FrameRecorder['finish']>>> {
  const recorder = await FrameRecorder.start({ ...settings, keyFrameSeconds: 1 }, 640, 360, { now: clock.now });
  expect(recorder).not.toBeNull();
  for (const color of COLORS) {
    for (let i = 0; i < 10; i += 1) {
      recorder!.add(coloredFrame(color));
      clock.ms += 100;
    }
  }
  return recorder!.finish();
}

describe('recording with the browser encoder', () => {
  it('makes a file the browser plays, as long as the recording, with each moment in its place', async () => {
    const clock = new FakeClock();
    const recording = await recordColors(clock);
    expect(recording.durationMs).toBe(5000);
    expect(recording.frames[0]!.key).toBe(true);
    expect(keyFrameTimes(recording.frames)).toEqual([0, 1000, 2000, 3000, 4000]);

    const video = await load(muxWebm(recording.frames, { track: recording.track, durationMs: recording.durationMs, app: 'test' }));
    expect(video.duration).toBeCloseTo(5, 1);
    expect(video.videoWidth).toBe(640);
    expect(video.videoHeight).toBe(360);
    for (const [index, color] of COLORS.entries()) {
      const seen = await colorAt(video, index + 0.5);
      expect(near(seen, color), `second ${index}: saw ${seen.join(',')}, wanted ${color.join(',')}`).toBe(true);
    }
  });

  it('makes a trimmed file that starts and ends where the requester chose', async () => {
    const clock = new FakeClock();
    const recording = await recordColors(clock);
    const trimmed = trimFrames(recording.frames, 2000, 4000);
    expect(trimmed.startMs).toBe(2000);
    const video = await load(muxWebm(trimmed.frames, { track: recording.track, durationMs: trimmed.durationMs, app: 'test' }));
    expect(video.duration).toBeCloseTo(2, 1);
    expect(near(await colorAt(video, 0.2), COLORS[2]!)).toBe(true);
    expect(near(await colorAt(video, 1.5), COLORS[3]!)).toBe(true);
  });

  it('leaves paused time out and starts again with a key frame', async () => {
    const clock = new FakeClock();
    const recorder = (await FrameRecorder.start(settings, 640, 360, { now: clock.now }))!;
    recorder.add(coloredFrame(COLORS[0]!));
    clock.ms += 500;
    recorder.pause();
    clock.ms += 60_000;
    recorder.add(coloredFrame(COLORS[1]!)); // ignored while paused
    recorder.resume();
    clock.ms += 100;
    recorder.add(coloredFrame(COLORS[2]!));
    const recording = await recorder.finish();
    expect(recording.frames.map((f) => [f.t, f.key])).toEqual([
      [0, true],
      [600, true],
    ]);
    expect(recording.durationMs).toBe(600);
  });

  it('fits a bigger tab inside the limits and keeps a changed shape with bars', async () => {
    const clock = new FakeClock();
    const recorder = (await FrameRecorder.start(settings, 1920, 1080, { now: clock.now }))!;
    expect(recorder.track).toMatchObject({ width: 640, height: 360 });
    recorder.add(coloredFrame(COLORS[0]!, 1920, 1080));
    clock.ms += 100;
    recorder.add(coloredFrame(COLORS[1]!, 500, 1000)); // the window became tall and narrow
    const recording = await recorder.finish();
    expect(recording.frames).toHaveLength(2);
  });

  it('stops at the time limit', async () => {
    const clock = new FakeClock();
    const limits: string[] = [];
    const recorder = (await FrameRecorder.start({ ...settings, maxSeconds: 1 }, 640, 360, {
      now: clock.now,
      onLimit: (reason) => limits.push(reason),
    }))!;
    for (let i = 0; i < 20; i += 1) {
      recorder.add(coloredFrame(COLORS[i % 5]!));
      clock.ms += 100;
    }
    expect(limits).toEqual(['time']);
    expect(recorder.stopped).toBe(true);
    const recording = await recorder.finish();
    expect(recording.durationMs).toBe(1000);
    expect(recording.frames.every((f) => f.t < 1000)).toBe(true);
  });

  it('stops at the size limit', async () => {
    const clock = new FakeClock();
    const limits: string[] = [];
    const recorder = (await FrameRecorder.start({ ...settings, maxBytes: 1 }, 640, 360, {
      now: clock.now,
      onLimit: (reason) => limits.push(reason),
    }))!;
    recorder.add(coloredFrame(COLORS[0]!));
    // The encoder hands frames back asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 200));
    clock.ms += 100;
    recorder.add(coloredFrame(COLORS[1]!));
    expect(limits).toEqual(['size']);
    await recorder.finish();
  });

  it('repeats the last picture while the page sits still, so it can be trimmed', async () => {
    const recorder = (await FrameRecorder.start({ ...settings, keyFrameSeconds: 0.2 }, 640, 360))!;
    recorder.add(coloredFrame(COLORS[0]!));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const recording = await recorder.finish();
    const keys = keyFrameTimes(recording.frames);
    expect(keys.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < keys.length; i += 1) expect(keys[i]! - keys[i - 1]!).toBeLessThan(450);
  });

  it('drops everything on abort', async () => {
    const recorder = (await FrameRecorder.start(settings, 640, 360))!;
    recorder.add(coloredFrame(COLORS[0]!));
    recorder.abort();
    expect(recorder.bytes).toBe(0);
    expect(recorder.stopped).toBe(true);
  });
});

describe("a captured tab's first frame", () => {
  const tracks: MediaStreamTrack[] = [];
  afterEach(() => {
    for (const track of tracks.splice(0)) track.stop();
  });

  /** A canvas track sends a frame only when asked, like a tab whose page does not change. */
  function stillTrack(): MediaStreamTrack {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 48;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgb(200, 30, 30)';
    context.fillRect(0, 0, 64, 48);
    const track = canvas.captureStream(0).getVideoTracks()[0]!;
    tracks.push(track);
    return track;
  }

  it('asks again when the first frame was lost, and gets one soon', async () => {
    const track = stillTrack();
    const reader = frameReader(track);
    // The frame sent as the reader started: here it is the one that gets lost.
    (await nextFrame(reader, 2000))?.close();

    const started = performance.now();
    const frame = await firstFrame(track, reader, 4000, 100);
    expect(frame).not.toBeNull();
    expect([frame!.displayWidth, frame!.displayHeight]).toEqual([64, 48]);
    expect(performance.now() - started).toBeLessThan(1500);
    frame!.close();
  });

  it('without asking again, nothing more comes from a still page', async () => {
    const track = stillTrack();
    const reader = frameReader(track);
    (await nextFrame(reader, 2000))?.close();
    expect(await nextFrame(reader, 600)).toBeNull();
  });

  it('gives up after the time allowed, and at once when the track ends', async () => {
    // A track that never sends a frame, even when asked.
    const Generator = (globalThis as { MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => MediaStreamTrack })
      .MediaStreamTrackGenerator!;
    const silent = new Generator({ kind: 'video' });
    tracks.push(silent);
    let started = performance.now();
    expect(await firstFrame(silent, frameReader(silent), 500, 100)).toBeNull();
    expect(performance.now() - started).toBeGreaterThanOrEqual(480);

    const ended = stillTrack();
    const reader = frameReader(ended);
    (await nextFrame(reader, 2000))?.close();
    started = performance.now();
    ended.stop();
    expect(await firstFrame(ended, reader, 4000, 100)).toBeNull();
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
