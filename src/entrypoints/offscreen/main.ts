import { browser } from 'wxt/browser';
import { FrameRecorder, type Recording } from '@/capture/encoder';
import { blobToDataUrl, firstFrame, frameReader, frameToJpeg, nextFrame, openTabStream } from '@/capture/tab-stream';
import { NS } from '@/lib/ns';
import {
  MEDIA_CHANNEL,
  isOffscreenRequest,
  type MediaMessage,
  type OffscreenEvent,
  type OffscreenRequest,
  type OffscreenStatus,
  type PictureResult,
  type StopReason,
} from '@/lib/messages';
import { loadHelpRules, loadRecordingRules } from '@/rules/help';

/**
 * Offscreen document: the only place a tab is captured.
 *
 * The background worker opens it with a one-time stream id for the tab the
 * requester chose. It records the tab's picture into memory (see
 * `capture/encoder.ts`), or takes one picture. A finished recording is held
 * here, one per tab, while the requester checks it in the toolbar popup, which
 * closes and opens again as the requester works: each time it opens, it gets a
 * copy. The recording is let go when the request is sent or deleted, or its
 * tab closes. Nothing is written to disk and nothing is sent from here: only
 * the popup sends, and only when the requester says so.
 */

const recordingRules = loadRecordingRules();
const pictureRules = loadHelpRules().pictures;
/** How long to wait for the tab's first frame. A busy computer can take seconds. */
const FIRST_FRAME_MS = 8000;
/** A picture uses the newest frame within this time: the first may come from before the blur. */
const STILL_SETTLE_MS = 400;
const ALIVE_MS = 20_000;

interface Session {
  readonly stream: MediaStream;
  readonly reader: ReadableStreamDefaultReader<VideoFrame>;
  readonly recorder: FrameRecorder;
  readonly owner: number;
  readonly alive: ReturnType<typeof setInterval>;
}

let session: Session | null = null;

interface Held {
  readonly recording: Recording;
  /** Why it stopped, until the popup has been told once. */
  stopped: StopReason | null;
}
/** Finished recordings, by the tab they were made of, until their request is sent or deleted. */
const held = new Map<number, Held>();

function tell(message: OffscreenEvent): void {
  browser.runtime.sendMessage(message).catch(() => undefined);
}

function status(ok = true, error?: string): OffscreenStatus {
  return {
    ok,
    recording: session !== null,
    holding: held.size > 0,
    elapsedMs: session?.recorder.elapsedMs ?? 0,
    paused: session?.recorder.paused ?? false,
    bytes: session?.recorder.bytes ?? 0,
    ...(error ? { error } : {}),
  };
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

async function record(streamId: string, owner: number): Promise<OffscreenStatus> {
  if (session) return status(false, 'busy');
  let stream: MediaStream;
  try {
    stream = await openTabStream(streamId, recordingRules);
  } catch (error) {
    return status(false, String(error));
  }
  const track = stream.getVideoTracks()[0];
  if (!track) {
    stopTracks(stream);
    return status(false, 'no video');
  }
  const reader = frameReader(track);
  const first = await firstFrame(track, reader, FIRST_FRAME_MS);
  if (!first) {
    stopTracks(stream);
    return status(false, 'no frame');
  }
  const recorder = await FrameRecorder.start(recordingRules, first.displayWidth, first.displayHeight, {
    onLimit: (reason) => tell({ type: 'offscreen-stopped', reason }),
    onError: () => tell({ type: 'offscreen-stopped', reason: 'error' }),
  });
  if (!recorder) {
    first.close();
    stopTracks(stream);
    return status(false, 'no encoder');
  }
  recorder.add(first);
  // A new recording of the tab replaces the one its request held.
  held.delete(owner);
  track.addEventListener('ended', () => {
    if (session?.recorder === recorder) tell({ type: 'offscreen-stopped', reason: 'ended' });
  });
  // Keeps the background worker awake, so it can pause, resume and stop the recording.
  const alive = setInterval(() => tell({ type: 'offscreen-alive' }), ALIVE_MS);
  session = { stream, reader, recorder, owner, alive };
  void pump(reader, recorder);
  return status();
}

async function pump(reader: ReadableStreamDefaultReader<VideoFrame>, recorder: FrameRecorder): Promise<void> {
  for (;;) {
    let result: ReadableStreamReadResult<VideoFrame>;
    try {
      result = await reader.read();
    } catch {
      return;
    }
    if (result.done) return;
    recorder.add(result.value);
  }
}

async function stop(reason: StopReason): Promise<OffscreenStatus> {
  const current = session;
  if (!current) return status();
  session = null;
  clearInterval(current.alive);
  await current.reader.cancel().catch(() => undefined);
  stopTracks(current.stream);
  const recording = await current.recorder.finish();
  if (recording.frames.length > 0) held.set(current.owner, { recording, stopped: reason });
  return { ...status(), elapsedMs: recording.durationMs, bytes: recording.bytes };
}

function discard(owner: number): OffscreenStatus {
  if (session?.owner === owner) {
    const current = session;
    session = null;
    clearInterval(current.alive);
    void current.reader.cancel().catch(() => undefined);
    stopTracks(current.stream);
    current.recorder.abort();
  }
  held.delete(owner);
  return status();
}

async function still(streamId: string): Promise<PictureResult> {
  let stream: MediaStream;
  try {
    stream = await openTabStream(streamId, { ...pictureRules, frameRate: 30 });
  } catch {
    return { ok: false, reason: 'failed' };
  }
  try {
    const track = stream.getVideoTracks()[0];
    if (!track) return { ok: false, reason: 'failed' };
    const reader = frameReader(track);
    let frame = await firstFrame(track, reader, FIRST_FRAME_MS);
    if (!frame) return { ok: false, reason: 'failed' };
    // Keep the newest frame that comes soon: the page may still be drawing its blur.
    const until = performance.now() + STILL_SETTLE_MS;
    for (let left = STILL_SETTLE_MS; left > 0; left = until - performance.now()) {
      const newer = await nextFrame(reader, left);
      if (!newer) break;
      frame.close();
      frame = newer;
    }
    try {
      const picture = await frameToJpeg(frame, pictureRules.maxWidth, pictureRules.maxHeight, pictureRules.quality);
      return { ok: true, dataUrl: await blobToDataUrl(picture.blob), width: picture.width, height: picture.height };
    } finally {
      frame.close();
      await reader.cancel().catch(() => undefined);
    }
  } catch {
    return { ok: false, reason: 'failed' };
  } finally {
    stopTracks(stream);
  }
}

async function handle(message: OffscreenRequest): Promise<unknown> {
  switch (message.type) {
    case 'offscreen-record':
      return record(message.streamId, message.owner);
    case 'offscreen-pause':
      session?.recorder.pause();
      return status();
    case 'offscreen-resume':
      session?.recorder.resume();
      return status();
    case 'offscreen-stop':
      return stop(message.reason);
    case 'offscreen-discard':
      return discard(message.owner);
    case 'offscreen-status':
      return status();
    case 'offscreen-still':
      return still(message.streamId);
  }
}

browser.runtime.onMessage.addListener((message, _sender, sendResponse): true | undefined => {
  if (!isOffscreenRequest(message)) return;
  void handle(message).then(sendResponse, (error: unknown) => sendResponse(status(false, String(error))));
  return true;
});

// The popup collects a recording here, each time it opens. Runtime messages carry
// only JSON; this channel carries the frames as they are, between the extension's
// own pages.
const channel = new BroadcastChannel(`${NS}-${MEDIA_CHANNEL}`);
channel.addEventListener('message', (event: MessageEvent<MediaMessage>) => {
  const message = event.data;
  if (message?.type !== 'want-recording') return;
  const entry = held.get(message.owner);
  if (!entry) {
    channel.postMessage({ type: 'no-recording', owner: message.owner } satisfies MediaMessage);
    return;
  }
  const { recording } = entry;
  const reply: MediaMessage = {
    type: 'recording',
    owner: message.owner,
    frames: recording.frames,
    codecId: recording.track.codecId,
    width: recording.track.width,
    height: recording.track.height,
    durationMs: recording.durationMs,
    stopped: entry.stopped,
  };
  // The message is copied as it is posted: the popup gets its own copy, and this one stays.
  channel.postMessage(reply);
  entry.stopped = null;
});
