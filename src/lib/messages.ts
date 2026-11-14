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
  | { type: 'show'; id: string }
  | { type: 'toggle-panel' };

/** What the content script knows about its page. */
export interface PageState {
  hostname: string;
  /** True when the user paused the add-on on this site. */
  paused: boolean;
  findings: FindingView[];
}

/** Sent by a content script to the background worker. */
export type BackgroundRequest =
  | { type: 'findings-count'; count: number }
  | { type: 'open-options' }
  | { type: 'leave-page' };

const CONTENT_TYPES = new Set(['get-state', 'fix', 'undo', 'dismiss', 'fix-all', 'show', 'toggle-panel']);
const BACKGROUND_TYPES = new Set(['findings-count', 'open-options', 'leave-page']);

export function isContentRequest(message: unknown): message is ContentRequest {
  return hasType(message) && CONTENT_TYPES.has(message.type);
}

export function isBackgroundRequest(message: unknown): message is BackgroundRequest {
  return hasType(message) && BACKGROUND_TYPES.has(message.type);
}

function hasType(message: unknown): message is { type: string } {
  return typeof message === 'object' && message !== null && typeof (message as { type?: unknown }).type === 'string';
}
