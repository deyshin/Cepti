/**
 * Neutral internal namespace.
 *
 * Used for storage keys, DOM attributes and the overlay element name. It is
 * never shown to users and must not change when the product is renamed, or
 * stored settings would be lost. The product name lives in `src/brand.ts`.
 */
export const NS = 'dpx';

/** Marks DOM nodes this add-on inserted into the page. Detectors skip them. */
export const ATTR_UI = `data-${NS}-ui`;

/** Marks page elements that a fix has changed. */
export const ATTR_FIXED = `data-${NS}-fixed`;

/** Tag name of the overlay host element. */
export const OVERLAY_TAG = `${NS}-overlay`;

/** Keys in chrome.storage.local. */
export const STORAGE_KEYS = {
  settings: `${NS}:settings`,
  timers: `${NS}:timers`,
  reports: `${NS}:reports`,
  /** Set only while a tab is being recorded for a help request. */
  recording: `${NS}:recording`,
} as const;

/** Tag name of the "Recording" bar's host element. */
export const RECORDING_BAR_TAG = `${NS}-recording-bar`;
