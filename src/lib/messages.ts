import type { FindingView } from '@/types';

/**
 * Messages between the extension's own parts. All of it stays on the device:
 * `runtime.sendMessage` and `tabs.sendMessage` never leave the browser.
 */

/** Sent to a tab's content script (by the popup or the background worker). */
export type ContentRequest =
  | { type: 'get-state' }
  | { type: 'fix'; id: string }
  | { type: 'undo'; id: string }
  | { type: 'dismiss'; id: string }
  | { type: 'fix-all' }
  | { type: 'restore-dismissed' }
  | { type: 'show'; id: string }
  | { type: 'toggle-panel' }
  | { type: 'start-report' };

/** What the content script knows about its page. */
export interface PageState {
  hostname: string;
  /** The page's address without its query string or fragment. */
  address?: string;
  /** True when the user paused the add-on on this site. */
  paused: boolean;
  findings: FindingView[];
}

/** Sent by a content script to the background worker. */
export type BackgroundRequest =
  | { type: 'findings-count'; count: number }
  | { type: 'open-options' }
  | { type: 'leave-page' }
  /** Asks for a JPEG of the visible part of the sender's tab. Answered with a data URL or null. */
  | { type: 'capture-tab'; quality: number };

// --- "Show us where it hurts" ----------------------------------------------
//
// The help page (an extension page in its own tab) asks the background worker
// to record or picture the page the requester came from. The worker gets the
// browser's permission, blurs the page's text fields, and has the offscreen
// document capture the tab. Recordings stay in memory until the requester
// sends or deletes them; the only thing that goes over the network is what
// the help page sends when the requester presses Send.

/** The keyboard command that stops a recording. wxt.config.ts declares it under the same name. */
export const STOP_RECORDING_COMMAND = 'stop-recording';

/** Why a recording ended. */
export type StopReason = 'asked' | 'time' | 'size' | 'tab-closed' | 'ended' | 'error';

/** Why recording or taking a picture could not start. */
export type HelpFailure = 'no-permission' | 'busy' | 'unsupported' | 'tab-gone' | 'failed';

/** Sent to the background worker by the help page, the popup, the page's recording bar and the field blur script. */
export type HelpRequest =
  /** Popup: open a help page for this tab. */
  | { type: 'help-open'; tabId: number }
  /** Help page: start recording this tab. Answered with a `HelpResult`. */
  | { type: 'help-record-start'; tabId: number }
  /** Anyone: stop the recording. */
  | { type: 'help-record-stop' }
  /** Anyone: answered with a `RecordStatus`. */
  | { type: 'help-record-status' }
  /** Help page: it has the recording; the offscreen document can go. */
  | { type: 'help-recording-taken' }
  /** Help page: the requester deleted the recording, or the page is closing. */
  | { type: 'help-recording-drop' }
  /** Help page: a picture of this tab. Answered with a `PictureResult`. */
  | { type: 'help-picture'; tabId: number }
  /** Field blur script: should this frame blur its fields? Answered with `{ blur: boolean }`. */
  | { type: 'fields-state' }
  /** Field blur script, top frame: a new page has its fields blurred. */
  | { type: 'fields-ready' }
  /** Field blur script, top frame: the page is going away. */
  | { type: 'fields-leaving' };

/** Sent to the background worker by the offscreen document. */
export type OffscreenEvent =
  /** The recording stopped by itself. */
  | { type: 'offscreen-stopped'; reason: StopReason }
  /** Keeps the worker awake while recording. */
  | { type: 'offscreen-alive' };

export type HelpResult = { ok: true } | { ok: false; reason: HelpFailure };

/** A picture as a JPEG data URL, or why there is none. */
export type PictureResult = { ok: true; dataUrl: string; width: number; height: number } | { ok: false; reason: HelpFailure };

export interface RecordStatus {
  recording: boolean;
  /** The recorded tab while recording. */
  tabId: number | null;
  /** True when the asking tab is the one being recorded. */
  thisTab: boolean;
  elapsedMs: number;
  paused: boolean;
  maxSeconds: number;
  /** The keyboard shortcut that stops recording, like "Alt+Shift+S"; "" if none is set. */
  shortcut: string;
}

/** Sent by the background worker to the help pages. */
export type HelpEvent =
  | { type: 'help-recording-stopped'; tabId: number; reason: StopReason; durationMs: number }
  | { type: 'help-recording-lost' };

/** Sent by the background worker to every frame of a tab. Answered with `true`. */
export type FieldsRequest = { type: 'fields-blur'; on: boolean };

/** Sent by the background worker to the top frame of the recorded tab. */
export type BarRequest = { type: 'recording-bar'; status: RecordStatus | null };

/** Sent by the background worker to the offscreen document. */
export type OffscreenRequest =
  /** `owner` is the help page's tab: only it gets the recording. */
  | { target: 'offscreen'; type: 'offscreen-record'; streamId: string; owner: number }
  | { target: 'offscreen'; type: 'offscreen-pause' }
  | { target: 'offscreen'; type: 'offscreen-resume' }
  | { target: 'offscreen'; type: 'offscreen-stop' }
  | { target: 'offscreen'; type: 'offscreen-discard'; owner: number }
  | { target: 'offscreen'; type: 'offscreen-status' }
  | { target: 'offscreen'; type: 'offscreen-still'; streamId: string };

/** The offscreen document's answer to start, stop and status. */
export interface OffscreenStatus {
  ok: boolean;
  recording: boolean;
  /** A finished recording is waiting for the help page. */
  holding: boolean;
  elapsedMs: number;
  paused: boolean;
  bytes: number;
  /** Set when `ok` is false. */
  error?: string;
}

/**
 * Messages on the BroadcastChannel between the offscreen document and the help
 * page. A recording is too big for runtime messages (they are JSON); the
 * channel carries it as structured data, between the extension's own pages only.
 */
export type MediaMessage =
  | { type: 'want-recording'; owner: number }
  | {
      type: 'recording';
      owner: number;
      frames: { t: number; key: boolean; data: Uint8Array }[];
      codecId: 'V_VP8' | 'V_VP9';
      width: number;
      height: number;
      durationMs: number;
    }
  | { type: 'no-recording'; owner: number };

/** Name of the BroadcastChannel above. */
export const MEDIA_CHANNEL = 'media';

const HELP_TYPES = new Set([
  'help-open',
  'help-record-start',
  'help-record-stop',
  'help-record-status',
  'help-recording-taken',
  'help-recording-drop',
  'help-picture',
  'fields-state',
  'fields-ready',
  'fields-leaving',
]);
const OFFSCREEN_EVENT_TYPES = new Set(['offscreen-stopped', 'offscreen-alive']);
const HELP_EVENT_TYPES = new Set(['help-recording-stopped', 'help-recording-lost']);

export function isHelpRequest(message: unknown): message is HelpRequest {
  return hasType(message) && HELP_TYPES.has(message.type);
}

export function isOffscreenEvent(message: unknown): message is OffscreenEvent {
  return hasType(message) && OFFSCREEN_EVENT_TYPES.has(message.type);
}

export function isHelpEvent(message: unknown): message is HelpEvent {
  return hasType(message) && HELP_EVENT_TYPES.has(message.type);
}

export function isFieldsRequest(message: unknown): message is FieldsRequest {
  return hasType(message) && message.type === 'fields-blur' && typeof (message as { on?: unknown }).on === 'boolean';
}

export function isBarRequest(message: unknown): message is BarRequest {
  return hasType(message) && message.type === 'recording-bar';
}

export function isOffscreenRequest(message: unknown): message is OffscreenRequest {
  return hasType(message) && (message as { target?: unknown }).target === 'offscreen';
}

export function isRecordStatus(value: unknown): value is RecordStatus {
  if (typeof value !== 'object' || value === null) return false;
  const status = value as Record<string, unknown>;
  return typeof status.recording === 'boolean' && typeof status.elapsedMs === 'number' && typeof status.thisTab === 'boolean';
}

const CONTENT_TYPES = new Set([
  'get-state',
  'fix',
  'undo',
  'dismiss',
  'fix-all',
  'restore-dismissed',
  'show',
  'toggle-panel',
  'start-report',
]);
const BACKGROUND_TYPES = new Set(['findings-count', 'open-options', 'leave-page', 'capture-tab']);

/** True when a reply from a tab has the shape of a `PageState`. */
export function isPageState(value: unknown): value is PageState {
  if (typeof value !== 'object' || value === null) return false;
  const state = value as Record<string, unknown>;
  return typeof state.hostname === 'string' && typeof state.paused === 'boolean' && Array.isArray(state.findings);
}

export function isContentRequest(message: unknown): message is ContentRequest {
  return hasType(message) && CONTENT_TYPES.has(message.type);
}

export function isBackgroundRequest(message: unknown): message is BackgroundRequest {
  return hasType(message) && BACKGROUND_TYPES.has(message.type);
}

function hasType(message: unknown): message is { type: string } {
  return typeof message === 'object' && message !== null && typeof (message as { type?: unknown }).type === 'string';
}
