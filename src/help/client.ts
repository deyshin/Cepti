/**
 * The only code in the add-on that uses the network.
 *
 * It runs in the help form in the toolbar popup only, and only after the
 * requester presses Send request. It talks to two places: the practice's
 * intake API (the address in `rules/help.json`), and, for a recording, the
 * one-time upload address that API hands out, which must be on a host listed
 * in the same file.
 *
 * No cookies and no referrer: each request carries what the form says it
 * sends, right above Send, and nothing that identifies the browser beyond
 * what every request does. Requests to the API refuse redirects. The
 * upload uses XMLHttpRequest for its progress events, which follows a redirect
 * on its own; its address comes from the API and must be on a listed host.
 */

export type SendFailure =
  | 'too-fast'
  | 'rate-limited'
  | 'too-large'
  | 'refused'
  | 'delivery'
  | 'network'
  | 'timeout'
  | 'unreadable';

export type SendResult =
  | { ok: true; caseNumber: string; autoReply: string }
  | { ok: false; reason: 'invalid'; errors: Record<string, string> }
  | { ok: false; reason: SendFailure };

export type UploadFailure = 'invalid' | 'too-large' | 'rate-limited' | 'unavailable' | 'network' | 'timeout' | 'refused';

export type UploadTicket =
  | { ok: true; uploadUrl: string; recording: string; headers: Record<string, string> }
  | { ok: false; reason: UploadFailure };

export type UploadResult = { ok: true } | { ok: false; reason: UploadFailure };

/** Options every request uses. */
const BASE: RequestInit = {
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  redirect: 'error',
  cache: 'no-store',
  mode: 'cors',
};

async function post(url: string, body: FormData, timeoutMs: number): Promise<Response> {
  return fetch(url, {
    ...BASE,
    method: 'POST',
    body,
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function failureOf(error: unknown): 'timeout' | 'network' {
  return error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError') ? 'timeout' : 'network';
}

async function json(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Sends a help request to the intake API. Never throws. */
export async function sendHelpRequest(endpoint: string, body: FormData, timeoutMs: number): Promise<SendResult> {
  let response: Response;
  try {
    response = await post(endpoint, body, timeoutMs);
  } catch (error) {
    // Includes a refusal without CORS headers, which the browser reports as a network error.
    return { ok: false, reason: failureOf(error) };
  }
  const result = await json(response);
  if (response.ok && result?.ok === true && typeof result.caseNumber === 'string') {
    return {
      ok: true,
      caseNumber: result.caseNumber,
      autoReply: typeof result.autoReply === 'string' ? result.autoReply : 'no-email',
    };
  }
  if (result?.reason === 'invalid' && typeof result.errors === 'object' && result.errors !== null) {
    const errors: Record<string, string> = {};
    for (const [key, value] of Object.entries(result.errors)) if (typeof value === 'string') errors[key] = value;
    return { ok: false, reason: 'invalid', errors };
  }
  if (result?.reason === 'too-fast') return { ok: false, reason: 'too-fast' };
  if (response.status === 429) return { ok: false, reason: 'rate-limited' };
  if (response.status === 413) return { ok: false, reason: 'too-large' };
  if (response.status === 403 || response.status === 415) return { ok: false, reason: 'refused' };
  if (response.status === 400 && result?.reason === 'unreadable') return { ok: false, reason: 'unreadable' };
  return { ok: false, reason: 'delivery' };
}

/** True for an https address on one of the listed hosts, with no user name or password. */
export function isAllowedUploadUrl(value: string, hosts: readonly string[]): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && hosts.includes(url.hostname);
  } catch {
    return false;
  }
}

/** Request headers an upload address may ask for. Anything else is ignored. */
const UPLOAD_HEADER = /^(x-[a-z0-9-]+|content-type)$/i;
const RECORDING_ID = /^[\w.\/-]{1,200}$/;

/**
 * Asks the intake API for a one-time address to upload a recording to. The
 * recording itself never passes through the API (its requests are capped at
 * a few megabytes); it goes straight to the practice's private storage.
 */
export async function requestUpload(
  endpoint: string,
  recording: { type: string; size: number; seconds: number },
  hosts: readonly string[],
  timeoutMs: number,
): Promise<UploadTicket> {
  const body = new FormData();
  body.set('type', recording.type);
  body.set('size', String(recording.size));
  body.set('seconds', String(Math.round(recording.seconds)));
  let response: Response;
  try {
    response = await post(endpoint, body, timeoutMs);
  } catch (error) {
    return { ok: false, reason: failureOf(error) };
  }
  const result = await json(response);
  if (response.ok && result?.ok === true) {
    const { uploadUrl, recording: id } = result;
    if (typeof uploadUrl !== 'string' || !isAllowedUploadUrl(uploadUrl, hosts)) return { ok: false, reason: 'refused' };
    if (typeof id !== 'string' || !RECORDING_ID.test(id)) return { ok: false, reason: 'refused' };
    const headers: Record<string, string> = {};
    if (typeof result.headers === 'object' && result.headers !== null) {
      for (const [name, value] of Object.entries(result.headers)) {
        if (UPLOAD_HEADER.test(name) && typeof value === 'string') headers[name] = value;
      }
    }
    return { ok: true, uploadUrl, recording: id, headers };
  }
  if (response.status === 413 || result?.reason === 'too-large') return { ok: false, reason: 'too-large' };
  if (response.status === 429) return { ok: false, reason: 'rate-limited' };
  if (response.status === 400) return { ok: false, reason: 'invalid' };
  if (response.status === 403) return { ok: false, reason: 'refused' };
  return { ok: false, reason: 'unavailable' };
}

/** Uploads the recording to its one-time address, reporting progress from 0 to 1. */
export function uploadRecording(
  ticket: { uploadUrl: string; headers: Record<string, string> },
  blob: Blob,
  hosts: readonly string[],
  onProgress: (fraction: number) => void,
  timeoutMs: number,
): Promise<UploadResult> {
  if (!isAllowedUploadUrl(ticket.uploadUrl, hosts)) return Promise.resolve({ ok: false, reason: 'refused' });
  return new Promise((resolve) => {
    // XMLHttpRequest, not fetch: it reports upload progress, which a big recording needs.
    const request = new XMLHttpRequest();
    request.open('PUT', ticket.uploadUrl);
    request.timeout = timeoutMs;
    request.withCredentials = false;
    request.setRequestHeader('Content-Type', blob.type || 'video/webm');
    for (const [name, value] of Object.entries(ticket.headers)) request.setRequestHeader(name, value);
    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    });
    request.addEventListener('load', () => {
      if (request.status >= 200 && request.status < 300) {
        onProgress(1);
        resolve({ ok: true });
      } else {
        resolve({ ok: false, reason: request.status === 413 ? 'too-large' : request.status === 403 ? 'refused' : 'unavailable' });
      }
    });
    request.addEventListener('error', () => resolve({ ok: false, reason: 'network' }));
    request.addEventListener('timeout', () => resolve({ ok: false, reason: 'timeout' }));
    request.addEventListener('abort', () => resolve({ ok: false, reason: 'network' }));
    request.send(blob);
  });
}
