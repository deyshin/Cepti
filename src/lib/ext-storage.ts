import { browser } from 'wxt/browser';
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
