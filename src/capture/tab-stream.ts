/**
 * Opening a captured tab as a stream of video frames, and taking one picture.
 *
 * Chrome hands the background worker a one-time stream id for the tab the
 * requester chose (`tabCapture.getMediaStreamId`). The offscreen document turns
 * it into a video track here and reads its frames. Picture only: the tab's
 * sound is never asked for.
 */

interface TrackProcessor {
  readonly readable: ReadableStream<VideoFrame>;
}
type TrackProcessorConstructor = new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => TrackProcessor;

export interface StreamLimits {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly frameRate: number;
}

/** The tab's picture as a media stream. Rejects if the id expired or was used already. */
export async function openTabStream(streamId: string, limits: StreamLimits): Promise<MediaStream> {
  // Chrome's own constraint names for tab capture; not in the standard types.
  // With maximums alone, Chrome draws every frame at exactly the maximum size,
  // the tab enlarged and boxed in black bars. A minimum as well lets it send
  // the tab at its own size, made smaller only when it is bigger than the limits.
  const constraints = {
    audio: false,
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
        minWidth: 2,
        minHeight: 2,
        maxWidth: limits.maxWidth,
        maxHeight: limits.maxHeight,
        maxFrameRate: limits.frameRate,
      },
    },
  } as unknown as MediaStreamConstraints;
  return navigator.mediaDevices.getUserMedia(constraints);
}

/** Reads the track's frames. Old frames are dropped if the reader falls behind. */
export function frameReader(track: MediaStreamTrack): ReadableStreamDefaultReader<VideoFrame> {
  const Processor = (globalThis as { MediaStreamTrackProcessor?: TrackProcessorConstructor }).MediaStreamTrackProcessor;
  if (!Processor) throw new Error('This browser cannot read the frames of a video track.');
  return new Processor({ track, maxBufferSize: 2 }).readable.getReader();
}

/** The next frame, or null if none comes in time or the stream ended. */
export async function nextFrame(reader: ReadableStreamDefaultReader<VideoFrame>, timeoutMs: number): Promise<VideoFrame | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  const read = reader.read().then(
    (result) => (result.done ? null : result.value), // lint-allow: no-typed-values (a video frame, not a form field)
    () => null,
  );
  const frame = await Promise.race([read, timeout]);
  clearTimeout(timer);
  if (frame === null) {
    // A frame that arrives after the timeout must still be closed.
    void read.then((late) => late?.close());
  }
  return frame;
}

/**
 * The track's first frame, or null if none comes in time or the stream ended.
 *
 * Chrome sends a tab's picture when the page changes, and once when a reader
 * starts. That one can be lost while the reader is being set up; a page that
 * does not change then sends nothing more. So while no frame has come, a second
 * reader is opened every `askEveryMs` for a moment: each new reader makes
 * Chrome send the picture again, to every reader of the track.
 */
export async function firstFrame(
  track: MediaStreamTrack,
  reader: ReadableStreamDefaultReader<VideoFrame>,
  timeoutMs: number,
  askEveryMs = 500,
): Promise<VideoFrame | null> {
  const read = reader.read().then(
    (result) => (result.done ? null : result.value), // lint-allow: no-typed-values (a video frame, not a form field)
    () => null,
  );
  const deadline = performance.now() + timeoutMs;
  let asking: ReadableStreamDefaultReader<VideoFrame> | null = null;
  try {
    for (let left = timeoutMs; left > 0; left = deadline - performance.now()) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = new Promise<'wait'>((resolve) => {
        timer = setTimeout(() => resolve('wait'), Math.min(askEveryMs, left));
      });
      const frame = await Promise.race([read, wait]);
      clearTimeout(timer);
      if (frame !== 'wait') return frame;
      if (performance.now() >= deadline) break;
      void asking?.cancel().catch(() => undefined);
      asking = frameReader(track);
      void asking.read().then(
        (result) => result.value?.close(), // lint-allow: no-typed-values (a video frame, not a form field)
        () => undefined,
      );
    }
    // A frame that arrives after the timeout must still be closed.
    void read.then((late) => late?.close());
    return null;
  } finally {
    void asking?.cancel().catch(() => undefined);
  }
}

export interface Still {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

/**
 * A JPEG of the frame, fitted inside the limits. The caller still owns the frame.
 */
export async function frameToJpeg(frame: VideoFrame, maxWidth: number, maxHeight: number, quality: number): Promise<Still> {
  const scale = Math.min(1, maxWidth / frame.displayWidth, maxHeight / frame.displayHeight);
  const width = Math.max(1, Math.round(frame.displayWidth * scale));
  const height = Math.max(1, Math.round(frame.displayHeight * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('No 2D canvas here.');
  context.drawImage(frame, 0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
  return { blob, width, height };
}

/** A data URL of the blob, for messages that carry only text. */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the picture.'));
    reader.readAsDataURL(blob);
  });
}
