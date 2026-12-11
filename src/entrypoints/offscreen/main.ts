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
} from '@/lib/messages';
import { loadHelpRules, loadRecordingRules } from '@/rules/help';

/**
 * Offscreen document: the only place a tab is captured.
 *
 * The background worker opens it with a one-time stream id for the tab the
 * requester chose. It records the tab's picture into memory (see
 * `capture/encoder.ts`), or takes one picture, and hands the result to the
 * requester's help page. Nothing is written to disk and nothing is sent from
 * here: only the help page sends, and only when the requester says so.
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
/** A finished recording, kept until its help page takes it. */
let held: { owner: number; recording: Recording } | null = null;

function tell(message: OffscreenEvent): void {
  browser.runtime.sendMessage(message).catch(() => undefined);
}

function status(ok = true, error?: string): OffscreenStatus {
  return {
    ok,
    recording: session !== null,
    holding: held !== null,
    elapsedMs: session?.recorder.elapsedMs ?? held?.recording.durationMs ?? 0,
    paused: session?.recorder.paused ?? false,
    bytes: session?.recorder.bytes ?? held?.recording.bytes ?? 0,
    ...(error ? { error } : {}),
  };
}

function stopTracks(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

async function record(streamId: string, owner: number): Promise<OffscreenStatus> {
  if (session) return status(false, 'busy');
  // A newer recording replaces one that was never collected.
  held = null;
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

async function stop(): Promise<OffscreenStatus> {
  const current = session;
  if (!current) return status();
  session = null;
  clearInterval(current.alive);
  await current.reader.cancel().catch(() => undefined);
  stopTracks(current.stream);
  const recording = await current.recorder.finish();
  held = recording.frames.length > 0 ? { owner: current.owner, recording } : null;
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
  if (held?.owner === owner) held = null;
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
      return stop();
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

// The help page collects the recording here. Runtime messages carry only JSON;
// this channel carries the frames as they are, between the extension's own pages.
const channel = new BroadcastChannel(`${NS}-${MEDIA_CHANNEL}`);
channel.addEventListener('message', (event: MessageEvent<MediaMessage>) => {
  const message = event.data;
  if (message?.type !== 'want-recording') return;
  if (!held || held.owner !== message.owner) {
    channel.postMessage({ type: 'no-recording', owner: message.owner } satisfies MediaMessage);
    return;
  }
  const { recording, owner } = held;
  const reply: MediaMessage = {
    type: 'recording',
    owner,
    frames: recording.frames,
    codecId: recording.track.codecId,
    width: recording.track.width,
    height: recording.track.height,
    durationMs: recording.durationMs,
  };
  // The message is copied as it is posted, so the help page has its own copy now.
  channel.postMessage(reply);
  held = null;
});
