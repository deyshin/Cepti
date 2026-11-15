import { DETECTOR_IDS, type DetectorId } from '@/types';

/** Everything the user can configure. Stored in chrome.storage.local. */
export interface Settings {
  version: 1;
  /** Which detectors run. */
  detectors: Record<DetectorId, boolean>;
  /** Show numbered badges on the page (the list is always available). */
  showBadges: boolean;
  /** Hostnames where the add-on does nothing. */
  pausedSites: string[];
  /** Hostnames the user chose to stay on after a lookalike warning. */
  trustedLookalikes: string[];
  /**
   * Keep a short, masked recording of the last moments on each page, in memory
   * only, so a report can include what led up to it. Off unless switched on.
   */
  recordActions: boolean;
}

export function defaultSettings(): Settings {
  return {
    version: 1,
    detectors: Object.fromEntries(DETECTOR_IDS.map((id) => [id, true])) as Record<DetectorId, boolean>,
    showBadges: true,
    pausedSites: [],
    trustedLookalikes: [],
    recordActions: false,
  };
}

/** Turns whatever is in storage into valid settings. Unknown or broken parts fall back to defaults. */
export function normalizeSettings(raw: unknown): Settings {
  const settings = defaultSettings();
  if (typeof raw !== 'object' || raw === null) return settings;
  const stored = raw as Record<string, unknown>;

  if (typeof stored.detectors === 'object' && stored.detectors !== null) {
    const detectors = stored.detectors as Record<string, unknown>;
    for (const id of DETECTOR_IDS) {
      if (typeof detectors[id] === 'boolean') settings.detectors[id] = detectors[id];
    }
  }
  if (typeof stored.showBadges === 'boolean') settings.showBadges = stored.showBadges;
  if (typeof stored.recordActions === 'boolean') settings.recordActions = stored.recordActions;
  settings.pausedSites = hostList(stored.pausedSites);
  settings.trustedLookalikes = hostList(stored.trustedLookalikes);
  return settings;
}

function hostList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const hosts = value
    .filter((item): item is string => typeof item === 'string')
    .map(normalizeHost)
    .filter((host) => host !== '');
  return [...new Set(hosts)].sort();
}

export function normalizeHost(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/\.$/, '');
}

export function isPaused(settings: Settings, hostname: string): boolean {
  return settings.pausedSites.includes(normalizeHost(hostname));
}

export function isTrustedLookalike(settings: Settings, hostname: string): boolean {
  return settings.trustedLookalikes.includes(normalizeHost(hostname));
}

/** Returns a copy with `hostname` added to or removed from a host list. */
export function withHost(
  settings: Settings,
  list: 'pausedSites' | 'trustedLookalikes',
  hostname: string,
  present: boolean,
): Settings {
  const host = normalizeHost(hostname);
  const next = new Set(settings[list]);
  if (present && host) next.add(host);
  else next.delete(host);
  return { ...settings, [list]: [...next].sort() };
}
