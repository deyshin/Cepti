import { browser } from 'wxt/browser';
import { expiredTimerKeys, TIMER_KEY_PREFIX } from '@/detectors/countdown';
import { MemoryStore } from '@/detectors/env';
import type { CountdownRules } from '@/rules';
import { STORAGE_KEYS } from './ns';
import { normalizeSettings, type Settings } from './settings';

/**
 * The only module that talks to extension storage.
 * Storage is `chrome.storage.local` only: it stays on this device and is
 * never synced.
 */

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.settings);
  return normalizeSettings(stored[STORAGE_KEYS.settings]);
}

export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.settings]: settings });
}

/** Reads, changes and writes settings in one step. Returns the new settings. */
export async function updateSettings(change: (current: Settings) => Settings): Promise<Settings> {
  const next = change(await loadSettings());
  await saveSettings(next);
  return next;
}

/** Calls `listener` whenever settings change, in any part of the extension. Returns a stop function. */
export function onSettingsChanged(listener: (settings: Settings) => void): () => void {
  const handler = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== 'local') return;
    const change = changes[STORAGE_KEYS.settings];
    if (change) listener(normalizeSettings(change.newValue));
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}

// --- timer observations ------------------------------------------------------
//
// The countdown detector remembers the last value each sale timer showed, so
// it can tell when a timer starts over on reload. Each record sits under its
// own storage key (so tabs never overwrite each other) and holds only hashes,
// a number of seconds and a time. See `src/detectors/countdown.ts`.

const timerStorageKey = (key: string) => `${STORAGE_KEYS.timers}:${key}`;
const WRITE_DELAY_MS = 1500;

/**
 * Loads the remembered timer values into a `MemoryStore`, deleting expired
 * ones, and returns the store. Later writes are saved back, batched.
 */
export async function loadTimerStore(rules: CountdownRules, now = Date.now()): Promise<MemoryStore> {
  const prefix = `${STORAGE_KEYS.timers}:`;
  let all: Record<string, unknown> = {};
  try {
    all = await browser.storage.local.get(null);
  } catch {
    // Storage is unavailable (extension reloading). Work from an empty memory.
  }

  const entries = Object.entries(all)
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, value]): [string, unknown] => [key.slice(prefix.length), value]);
  const expired = new Set(expiredTimerKeys(entries, now, rules));
  if (expired.size > 0) {
    void browser.storage.local.remove([...expired].map(timerStorageKey)).catch(() => undefined);
  }

  const store = new MemoryStore(Object.fromEntries(entries.filter(([key]) => !expired.has(key))));
  const pending = new Map<string, unknown>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = () => {
    timer = undefined;
    const writes: Record<string, unknown> = {};
    const removals: string[] = [];
    for (const [key, value] of pending) {
      if (value === undefined) removals.push(timerStorageKey(key));
      else writes[timerStorageKey(key)] = value;
    }
    pending.clear();
    if (Object.keys(writes).length > 0) void browser.storage.local.set(writes).catch(() => undefined);
    if (removals.length > 0) void browser.storage.local.remove(removals).catch(() => undefined);
  };

  store.onChange = (key, value) => {
    if (!key.startsWith(TIMER_KEY_PREFIX)) return;
    pending.set(key, value);
    timer ??= setTimeout(flush, WRITE_DELAY_MS);
  };
  return store;
}

/** Deletes every remembered timer value. Returns how many were deleted. */
export async function clearTimerRecords(): Promise<number> {
  const prefix = `${STORAGE_KEYS.timers}:`;
  const keys = Object.keys(await browser.storage.local.get(null)).filter((key) => key.startsWith(prefix));
  if (keys.length > 0) await browser.storage.local.remove(keys);
  return keys.length;
}

/** How many timer values are remembered right now. */
export async function countTimerRecords(): Promise<number> {
  const prefix = `${STORAGE_KEYS.timers}:`;
  return Object.keys(await browser.storage.local.get(null)).filter((key) => key.startsWith(prefix)).length;
}

// --- saved reports -----------------------------------------------------------
//
// "Report this page" keeps the reports the user chose to save, newest last,
// so they can be downloaded again from the options page. Never sent anywhere.

export async function loadReports(): Promise<unknown[]> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.reports);
  const list = stored[STORAGE_KEYS.reports];
  return Array.isArray(list) ? list : [];
}

/** Adds a report, dropping the oldest ones beyond `max`. */
export async function saveReport(report: unknown, max: number): Promise<void> {
  const list = [...(await loadReports()), report].slice(-max);
  await browser.storage.local.set({ [STORAGE_KEYS.reports]: list });
}

/** Deletes every saved report. Returns how many were deleted. */
export async function clearReports(): Promise<number> {
  const count = (await loadReports()).length;
  await browser.storage.local.remove(STORAGE_KEYS.reports);
  return count;
}

// --- recording in progress ---------------------------------------------------
//
// While a tab is recorded for a help request, this says so. The small script
// that blurs text fields reads it on every new page, so it can blur at once,
// before the page shows anything. It holds tab numbers and a time, nothing
// about the page. It is removed when the recording stops.

export interface RecordingFlag {
  /** The tab being recorded. */
  tabId: number;
  /** The help page's tab, which gets the recording. */
  helpTabId: number;
  /** `Date.now()` when the recording started. */
  startedAt: number;
}

function isRecordingFlag(value: unknown): value is RecordingFlag {
  if (typeof value !== 'object' || value === null) return false;
  const flag = value as Record<string, unknown>;
  return typeof flag.tabId === 'number' && typeof flag.helpTabId === 'number' && typeof flag.startedAt === 'number';
}

export async function loadRecordingFlag(): Promise<RecordingFlag | null> {
  const stored = await browser.storage.local.get(STORAGE_KEYS.recording);
  const flag = stored[STORAGE_KEYS.recording];
  return isRecordingFlag(flag) ? flag : null;
}

export async function saveRecordingFlag(flag: RecordingFlag): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEYS.recording]: flag });
}

export async function clearRecordingFlag(): Promise<void> {
  await browser.storage.local.remove(STORAGE_KEYS.recording);
}

/** Calls `listener` when a recording starts or stops. Returns a stop function. */
export function onRecordingFlagChanged(listener: (flag: RecordingFlag | null) => void): () => void {
  const handler = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area !== 'local') return;
    const change = changes[STORAGE_KEYS.recording];
    if (change) listener(isRecordingFlag(change.newValue) ? change.newValue : null);
  };
  browser.storage.onChanged.addListener(handler);
  return () => browser.storage.onChanged.removeListener(handler);
}
