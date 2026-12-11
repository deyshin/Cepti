/**
 * Turns the frames of a captured tab into encoded video, in memory.
 *
 * Each frame is drawn onto a canvas of fixed size (fitted inside the limits,
 * with bars if the tab changes shape) and handed to the browser's own video
 * encoder (WebCodecs, VP8 first). Nothing leaves the device here. The encoded
 * frames are kept until the requester previews, trims and sends or deletes
 * them; see `webm.ts` and `trim.ts`.
 *
 * A captured tab only makes a new frame when its picture changes. When the page
 * sits still, the last picture is encoded again about once a second, so the
 * recording keeps its length and can be trimmed in one-second steps.
 */
import type { EncodedFrame, WebmTrack } from './webm';

export interface EncoderSettings {
  /** The recording stops on its own after this long. */
  readonly maxSeconds: number;
  /** The recording stops on its own when the encoded frames reach this size. */
  readonly maxBytes: number;
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly frameRate: number;
  /** A key frame (a place a trim can start) at least this often. */
  readonly keyFrameSeconds: number;
  /** Bits per second the encoder aims for. */
  readonly bitrate: number;
  /** WebCodecs codec strings, best first. Only VP8 and VP9 fit in a WebM file here. */
  readonly codecs: readonly string[];
}

export interface Recording {
  readonly frames: EncodedFrame[];
  readonly track: WebmTrack;
  readonly durationMs: number;
  readonly bytes: number;
}

export type LimitReason = 'time' | 'size';

export interface RecorderHooks {
  /** A limit was reached. The recorder takes no more frames; call `finish()`. */
  readonly onLimit?: (reason: LimitReason) => void;
  /** The encoder failed. The recorder takes no more frames; `finish()` gives what was made. */
  readonly onError?: (error: unknown) => void;
  /** A clock in milliseconds. Defaults to `performance.now()`. */
  readonly now?: () => number;
}

/** The WebM codec id for a WebCodecs codec string, or null if a WebM file here cannot hold it. */
export function codecIdFor(codec: string): WebmTrack['codecId'] | null {
  if (codec === 'vp8') return 'V_VP8';
  if (/^vp09\.\d\d\.\d\d\.\d\d/.test(codec)) return 'V_VP9';
  return null;
}

/** The source size fitted inside the limits, keeping its shape, in even numbers (encoders need them). */
export function fitSize(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  const even = (n: number) => Math.max(2, 2 * Math.round((n * scale) / 2));
  return { width: even(width), height: even(height) };
}

function encoderConfig(codec: string, width: number, height: number, settings: EncoderSettings): VideoEncoderConfig {
  return {
    codec,
    width,
    height,
    bitrate: settings.bitrate,
    framerate: settings.frameRate,
    latencyMode: 'realtime',
  };
}

/** The first codec in the list this browser can encode at this size, or null. */
export async function pickCodec(settings: EncoderSettings, width: number, height: number): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of settings.codecs) {
    if (!codecIdFor(codec)) continue;
    try {
      const { supported } = await VideoEncoder.isConfigSupported(encoderConfig(codec, width, height, settings));
      if (supported) return codec;
    } catch {
      // A codec string this browser does not know. Try the next.
    }
  }
  return null;
}

/** Records frames into memory. Make one with `FrameRecorder.start`. */
export class FrameRecorder {
  private readonly frames: EncodedFrame[] = [];
  private readonly encoder: VideoEncoder;
  private readonly canvas: OffscreenCanvas;
  private readonly context: OffscreenCanvasRenderingContext2D;
  private readonly now: () => number;
  private readonly startedAt: number;
  private readonly timer: ReturnType<typeof setInterval>;
  private pausedTotal = 0;
  private pausedAt: number | null = null;
  private stoppedAt: number | null = null;
  private lastFrameAt = -Infinity;
  private lastKeyAt = -Infinity;
  private lastT = -1;
  private hasPicture = false;
  private forceKey = true;
  private byteCount = 0;
  private failure: unknown = null;

  private constructor(
    private readonly settings: EncoderSettings,
    readonly track: WebmTrack,
    codec: string,
    private readonly hooks: RecorderHooks,
  ) {
    this.now = hooks.now ?? (() => performance.now());
    this.startedAt = this.now();
    this.canvas = new OffscreenCanvas(track.width, track.height);
    const context = this.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('No 2D canvas here.');
    this.context = context;
    this.context.fillStyle = '#000';
    this.context.fillRect(0, 0, track.width, track.height);
    this.encoder = new VideoEncoder({
      output: (chunk) => this.keep(chunk),
      error: (error) => this.fail(error),
    });
    this.encoder.configure(encoderConfig(codec, track.width, track.height, settings));
    // Repeats the last picture while the page sits still, and enforces the time limit.
    this.timer = setInterval(() => this.tick(), Math.max(50, Math.floor((settings.keyFrameSeconds * 1000) / 4)));
  }

  /**
   * Starts a recording sized for a source of `width` by `height`.
   * Resolves to null if this browser cannot encode any of the codecs.
   */
  static async start(
    settings: EncoderSettings,
    width: number,
    height: number,
    hooks: RecorderHooks = {},
  ): Promise<FrameRecorder | null> {
    const size = fitSize(width, height, settings.maxWidth, settings.maxHeight);
    const codec = await pickCodec(settings, size.width, size.height);
    const codecId = codec ? codecIdFor(codec) : null;
    if (!codec || !codecId) return null;
    return new FrameRecorder(settings, { codecId, ...size }, codec, hooks);
  }

  /** Milliseconds recorded so far, not counting pauses. */
  get elapsedMs(): number {
    const end = this.stoppedAt ?? this.pausedAt ?? this.now();
    return Math.max(0, end - this.startedAt - this.pausedTotal);
  }

  get bytes(): number {
    return this.byteCount;
  }

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  /** True once a limit, an error or `finish()` ended the recording. */
  get stopped(): boolean {
    return this.stoppedAt !== null;
  }

  /** Feeds one frame of the tab. The recorder closes it. */
  add(frame: VideoFrame): void {
    try {
      if (this.stopped || this.paused) return;
      const t = this.elapsedMs;
      if (this.checkLimits(t)) return;
      // The capture already limits the rate; this drops the odd frame that comes early.
      const tooSoon = t - this.lastFrameAt < (1000 / this.settings.frameRate) * 0.8;
      // A full encoder queue means the device is falling behind: skip, rather than pile up frames.
      const busy = this.encoder.encodeQueueSize > 2;
      this.draw(frame);
      if ((tooSoon || busy) && !this.keyDue(t)) return;
      this.encodeCanvas(t);
    } finally {
      frame.close();
    }
  }

  /** Stops taking frames until `resume()`, for example while the page loads. Paused time is left out. */
  pause(): void {
    if (this.stopped || this.paused) return;
    this.pausedAt = this.now();
  }

  resume(): void {
    if (this.pausedAt === null) return;
    this.pausedTotal += this.now() - this.pausedAt;
    this.pausedAt = null;
    // What comes next may be another page: start it with a key frame.
    this.forceKey = true;
  }

  /** Ends the recording and hands over what was recorded. */
  async finish(): Promise<Recording> {
    if (this.stoppedAt === null) this.stoppedAt = this.pausedAt ?? this.now();
    clearInterval(this.timer);
    if (this.encoder.state === 'configured') {
      try {
        await this.encoder.flush();
      } catch (error) {
        this.failure ??= error;
      }
    }
    if (this.encoder.state !== 'closed') this.encoder.close();
    const durationMs = Math.max(this.elapsedMs, this.lastT);
    return { frames: this.frames, track: this.track, durationMs, bytes: this.byteCount };
  }

  /** Ends the recording and drops everything. */
  abort(): void {
    this.stoppedAt ??= this.now();
    clearInterval(this.timer);
    if (this.encoder.state !== 'closed') this.encoder.close();
    this.frames.length = 0;
    this.byteCount = 0;
  }

  /** The encoder's error, if it failed. */
  get error(): unknown {
    return this.failure;
  }

  private tick(): void {
    if (this.stopped || this.paused) return;
    const t = this.elapsedMs;
    if (this.checkLimits(t)) return;
    if (this.hasPicture && this.keyDue(t) && this.encoder.encodeQueueSize <= 2) this.encodeCanvas(t);
  }

  private keyDue(t: number): boolean {
    return this.forceKey || t - this.lastKeyAt >= this.settings.keyFrameSeconds * 1000;
  }

  private checkLimits(t: number): boolean {
    if (t >= this.settings.maxSeconds * 1000) {
      this.stopForLimit('time');
      return true;
    }
    if (this.byteCount >= this.settings.maxBytes) {
      this.stopForLimit('size');
      return true;
    }
    return false;
  }

  private stopForLimit(reason: LimitReason): void {
    if (this.stopped) return;
    this.stoppedAt = this.pausedAt ?? this.now();
    this.hooks.onLimit?.(reason);
  }

  /** Draws the frame fitted onto the canvas, with black bars if its shape differs. */
  private draw(frame: VideoFrame): void {
    const { width, height } = this.track;
    const sourceWidth = frame.displayWidth;
    const sourceHeight = frame.displayHeight;
    if (sourceWidth === 0 || sourceHeight === 0) return;
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    const drawWidth = Math.round(sourceWidth * scale);
    const drawHeight = Math.round(sourceHeight * scale);
    if (drawWidth !== width || drawHeight !== height) this.context.fillRect(0, 0, width, height);
    this.context.drawImage(frame, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    this.hasPicture = true;
  }

  private encodeCanvas(elapsed: number): void {
    if (!this.hasPicture || this.encoder.state !== 'configured') return;
    // Times must go up, by at least a millisecond.
    const t = Math.max(Math.round(elapsed), this.lastT + 1);
    const keyFrame = this.keyDue(t);
    const frame = new VideoFrame(this.canvas, { timestamp: t * 1000 });
    try {
      this.encoder.encode(frame, { keyFrame });
    } catch (error) {
      this.fail(error);
      return;
    } finally {
      frame.close();
    }
    this.lastT = t;
    this.lastFrameAt = t;
    if (keyFrame) {
      this.lastKeyAt = t;
      this.forceKey = false;
    }
  }

  private keep(chunk: EncodedVideoChunk): void {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.frames.push({ t: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key', data });
    this.byteCount += data.length;
  }

  private fail(error: unknown): void {
    this.failure ??= error;
    if (!this.stopped) {
      this.stoppedAt = this.pausedAt ?? this.now();
      this.hooks.onError?.(error);
    }
  }
}
