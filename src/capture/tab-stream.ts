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
