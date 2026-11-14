import { isOurs } from '@/lib/dom';
import { selectorFor } from '@/lib/selector';
import { emptySiteOverride, type SiteOverride } from '@/rules';
import type { DetectorId, Finding, FixAction, Severity } from '@/types';

/**
 * Everything a detector may need from outside the DOM.
 *
 * Detectors are pure DOM code and never touch extension APIs. The content
 * script builds one env per page load; tests build their own.
 */
export interface DetectorEnv {
  /** Current time in ms since the epoch. Injectable so tests control time. */
  now(): number;
  /** True if the user has clicked or changed this element during this page load. */
  userTouched(el: Element): boolean;
  /** A finding id that stays the same for (detector, element, variant) while the element lives. */
  findingId(detectorId: DetectorId, el: Element, variant?: string): string;
  /** The element a finding id was issued for, if it is still alive. */
  elementFor(findingId: string): Element | null;
  /** Small key/value memory that survives reloads (the content script persists it). */
  readonly store: ObservationStore;
  /** Per-site overrides resolved for this page's hostname. */
  readonly site: SiteOverride;
  /** Unique per page load, so a detector can tell this visit from an earlier one. */
  readonly sessionId: string;
  /**
   * The page's hostname when the caller wants to state it (tests do).
   * Empty means "read it from the document's own location".
   */
  readonly hostname: string;
}

/** The hostname a detector should judge: the stated one, or the document's own. */
export function hostnameOf(env: DetectorEnv, root: Document): string {
  return (env.hostname || root.location?.hostname || '').toLowerCase().replace(/\.$/, '');
}

/** Synchronous key/value memory. Values must be plain JSON. */
export interface ObservationStore {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

export class MemoryStore implements ObservationStore {
  private readonly map = new Map<string, unknown>();
  /** Called after every write (`value` is undefined for a delete), so the owner can persist. */
  onChange?: (key: string, value: unknown) => void;

  constructor(initial?: Record<string, unknown>) {
    if (initial) for (const [key, value] of Object.entries(initial)) this.map.set(key, value);
  }

  get(key: string): unknown {
    return this.map.get(key);
  }

  set(key: string, value: unknown): void {
    this.map.set(key, value);
    this.onChange?.(key, value);
  }

  delete(key: string): void {
    if (this.map.delete(key)) this.onChange?.(key, undefined);
  }

  entries(): [string, unknown][] {
    return [...this.map.entries()];
  }

  toJSON(): Record<string, unknown> {
    return Object.fromEntries(this.map);
  }
}

export interface EnvOptions {
  now?: () => number;
  store?: ObservationStore;
  site?: SiteOverride;
  sessionId?: string;
  hostname?: string;
}

let sessionCounter = 0;

export class DefaultDetectorEnv implements DetectorEnv {
  readonly store: ObservationStore;
  readonly site: SiteOverride;
  readonly sessionId: string;
  readonly hostname: string;

  private readonly clock: () => number;
  private readonly touched = new WeakSet<Element>();
  private readonly idsByElement = new WeakMap<Element, Map<string, string>>();
  private readonly elementsById = new Map<string, WeakRef<Element>>();
  private readonly counters = new Map<DetectorId, number>();

  constructor(options: EnvOptions = {}) {
    this.clock = options.now ?? (() => Date.now());
    this.store = options.store ?? new MemoryStore();
    this.site = options.site ?? emptySiteOverride();
    this.sessionId = options.sessionId ?? `s${Date.now().toString(36)}-${++sessionCounter}`;
    this.hostname = options.hostname ?? '';
  }

  now(): number {
    return this.clock();
  }

  /** Records that the user acted on an element. Called by the content script. */
  markTouched(el: Element): void {
    this.touched.add(el);
  }

  userTouched(el: Element): boolean {
    return this.touched.has(el);
  }

  findingId(detectorId: DetectorId, el: Element, variant = ''): string {
    let ids = this.idsByElement.get(el);
    if (!ids) {
      ids = new Map();
      this.idsByElement.set(el, ids);
    }
    const key = `${detectorId}|${variant}`;
    let id = ids.get(key);
    if (!id) {
      const next = (this.counters.get(detectorId) ?? 0) + 1;
      this.counters.set(detectorId, next);
      id = `${detectorId}-${next}`;
      ids.set(key, id);
      this.elementsById.set(id, new WeakRef(el));
    }
    return id;
  }

  elementFor(findingId: string): Element | null {
    const el = this.elementsById.get(findingId)?.deref();
    return el?.isConnected ? el : null;
  }
}

/** Elements no detector should flag: our own UI and per-site ignore lists. */
export function isSkipped(env: DetectorEnv, el: Element): boolean {
  if (isOurs(el)) return true;
  for (const selector of env.site.ignoreSelectors) {
    if (el.closest(selector)) return true;
  }
  return false;
}

export interface FindingOptions {
  explanation: string;
  fix?: FixAction;
  /** Overrides the detector's default severity. */
  severity?: Severity;
  /** Distinguishes several findings from one detector on the same element. */
  variant?: string;
}

/** Builds a `Finding` for `el`, with a stable id and a selector that resolves to it. */
export function makeFinding(
  env: DetectorEnv,
  meta: { id: DetectorId; severity: Severity },
  el: Element,
  options: FindingOptions,
): Finding {
  const finding: Finding = {
    id: env.findingId(meta.id, el, options.variant),
    detectorId: meta.id,
    severity: options.severity ?? meta.severity,
    elementSelector: selectorFor(el),
    plainExplanation: options.explanation,
  };
  if (options.fix) finding.fix = options.fix;
  return finding;
}
