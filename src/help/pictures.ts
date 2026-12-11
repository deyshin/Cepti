/**
 * Pictures for a help request: from the page (a JPEG the add-on took) or from
 * the requester's computer. Big pictures are made smaller here, the way the
 * web form does it, so more fit under the intake API's limit. Drawing a picture
 * again also leaves its hidden details (like where a photo was taken) behind.
 */

/** Pictures smaller than this, and within the size limits, are sent as they are. */
const KEEP_BELOW_BYTES = 1_000_000;

export interface PreparedPicture {
  readonly blob: Blob;
  readonly name: string;
}

export function isPicture(file: Blob): boolean {
  return file.type.startsWith('image/');
}

/**
 * A JPEG no bigger than the limits, or the file as it is if it is small enough
 * already or the browser cannot open it (HEIC, for example: the API takes it).
 */
export async function preparePicture(
  file: Blob,
  name: string,
  limits: { maxWidth: number; maxHeight: number; quality: number },
): Promise<PreparedPicture> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { blob: file, name };
  }
  try {
    const scale = Math.min(1, limits.maxWidth / bitmap.width, limits.maxHeight / bitmap.height);
    if (scale === 1 && file.size < KEEP_BELOW_BYTES) return { blob: file, name };
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) return { blob: file, name };
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: limits.quality / 100 });
    return { blob, name: name.replace(/\.[^.]*$/, '') + '.jpg' };
  } finally {
    bitmap.close();
  }
}

/** A picture's data URL as a Blob. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([\w.+-]+\/[\w.+-]+);base64,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  try {
    const binary = atob(match[2]!);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: match[1] });
  } catch {
    return null;
  }
}

/** Like the web form: "350 KB", "4 MB", "12.5 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1_000_000) return `${Math.max(1, Math.round(bytes / 1000))} KB`;
  return `${(bytes / 1_000_000).toFixed(1).replace(/\.0$/, '')} MB`;
}

/** "0:05", "2:40". */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** "5 seconds", "1 minute 20 seconds", for screen readers. */
export function spokenTime(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(minutes === 1 ? '1 minute' : `${minutes} minutes`);
  if (seconds > 0 || minutes === 0) parts.push(seconds === 1 ? '1 second' : `${seconds} seconds`);
  return parts.join(' ');
}
