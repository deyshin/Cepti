import { createDetectors, DefaultDetectorEnv, runDetectors, type ObservationStore } from '@/detectors';
import { applyFix, FIX_LEAVES_PATTERN, type Undo } from '@/fixes';
import { buttonLabel, isOurs, labelTextFor, viewOf } from '@/lib/dom';
import type { PageState } from '@/lib/messages';
import { ATTR_UI, OVERLAY_TAG } from '@/lib/ns';
import { resolveSelector } from '@/lib/selector';
import { isPaused, isTrustedLookalike, type Settings } from '@/lib/settings';
import { STRINGS as S } from '@/lib/strings';
import { excerpt } from '@/lib/text';
import { Overlay, type BannerModel, type OverlayCallbacks } from '@/overlay/overlay';
import { PRODUCT_NAME } from '@/brand';
import type { Recorder, RecorderFactory } from '@/report/recorder';
import { buildReport, type Report, type ReportDraft } from '@/report/report';
import { detectorMetas, resolveSiteOverride, type Rules } from '@/rules';
import type { Detector, DetectorId, Finding, FindingStatus, FindingView } from '@/types';

/**
 * Runs the detectors on one page and keeps the overlay in step with them.
 *
 * It has no extension APIs in it: storage, messaging and navigation arrive as
 * `hooks`, so the whole thing can be tested on a plain document.
 */

export interface ControllerHooks {
  /** Number of open findings changed (drives the toolbar badge). */
  onCount?(open: number): void;
  onOpenSettings?(): void;
  /** The user chose "Leave this page" on the lookalike banner. */
  onLeavePage?(): void;
  /** The user chose "Do not warn me on this site" on the lookalike banner. */
  onTrustSite?(hostname: string): void;
  onDetectorError?(id: DetectorId, error: unknown): void;
  /** The user reviewed a report and chose to save it. */
  onSaveReport?(report: Report): void;
  /** Takes a picture of the visible page. Resolves to a data URL, or null. */
  onCapture?(): Promise<string | null>;
}

export interface ControllerOptions {
  doc: Document;
  rules: Rules;
  settings: Settings;
  /** Memory that survives reloads. The caller persists it. */
  store?: ObservationStore;
  now?: () => number;
  /** Overrides the document's hostname. For tests. */
  hostname?: string;
  /** Written into reports. */
  appVersion?: string;
  /** Starts the recording of recent actions. Left out, nothing is ever recorded. */
  recorder?: RecorderFactory;
  hooks?: ControllerHooks;
}

interface Entry {
  finding: Finding;
  status: FindingStatus;
  /** First-seen order. Decides the badge number. */
  seq: number;
  /** A few words from the element, captured when first seen (before any fix). */
  excerpt: string;
  undo?: Undo;
}

const OBSERVED_ATTRIBUTES = [
  'class',
  'style',
  'hidden',
  'open',
  'checked',
  'disabled',
  'aria-checked',
  'aria-hidden',
  'aria-label',
  'role',
  'value',
];

export class Controller {
  readonly env: DefaultDetectorEnv;

  private readonly doc: Document;
  private readonly view: Window;
  private readonly rules: Rules;
  private readonly hooks: ControllerHooks;
  private readonly hostname: string;
  private readonly detectors: Detector[];
  private readonly titles = new Map<DetectorId, string>();
  private readonly disabledHere: Set<DetectorId>;
  private readonly appVersion: string;
  private readonly recorderFactory: RecorderFactory | null;
  private recorder: Recorder | null = null;
  private readonly now: () => number;

  private settings: Settings;
  private overlay: Overlay | null = null;
  private readonly entries = new Map<string, Entry>();
  private seq = 0;
  private observer: MutationObserver | null = null;
  private timer = 0;
  private lastRunAt = Number.NEGATIVE_INFINITY;
  private pendingSince = 0;
  private started = false;
  private active = false;
  /** True while a fix or an undo of ours is changing the page. */
  private acting = false;
  private lastCount = -1;
  /** The address warning was closed on this page load. The finding stays listed. */
  private bannerDismissed = false;

  constructor(options: ControllerOptions) {
    this.doc = options.doc;
    this.view = viewOf(options.doc);
    this.rules = options.rules;
    this.settings = options.settings;
    this.hooks = options.hooks ?? {};
    this.appVersion = options.appVersion ?? '';
    this.recorderFactory = options.recorder ?? null;
    this.now = options.now ?? (() => Date.now());
    this.hostname = (options.hostname ?? options.doc.location?.hostname ?? '').toLowerCase();

    const site = resolveSiteOverride(this.rules, this.hostname);
    this.disabledHere = new Set(site.disableDetectors);
    const envOptions: ConstructorParameters<typeof DefaultDetectorEnv>[0] = { site };
    if (options.hostname) envOptions.hostname = this.hostname;
    if (options.store) envOptions.store = options.store;
    if (options.now) envOptions.now = options.now;
    this.env = new DefaultDetectorEnv(envOptions);

    this.detectors = createDetectors(this.rules, this.env);
    for (const meta of detectorMetas(this.rules)) this.titles.set(meta.id, meta.title);
  }

  // --- lifecycle -----------------------------------------------------------

  start(): void {
    if (this.started) return;
    this.started = true;
    this.doc.addEventListener('change', this.onUserEvent, true);
    this.doc.addEventListener('click', this.onUserEvent, true);
    this.doc.addEventListener('visibilitychange', this.onVisibilityChange);
    this.applyPauseState();
  }

  /** Stops everything and puts the page back as it was. */
  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.doc.removeEventListener('change', this.onUserEvent, true);
    this.doc.removeEventListener('click', this.onUserEvent, true);
    this.doc.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.deactivate();
  }

  setSettings(settings: Settings): void {
    const previous = this.settings;
    this.settings = settings;
    if (!this.started) return;

    const wasPaused = isPaused(previous, this.hostname);
    const nowPaused = isPaused(settings, this.hostname);
    if (wasPaused !== nowPaused) {
      this.applyPauseState();
      return;
    }
    if (!this.active) return;
    this.syncRecorder();

    // Findings from detectors that were just switched off go away, unless a
    // fix is in place (then the user can still undo it).
    for (const [id, entry] of this.entries) {
      if (!this.isEnabled(entry.finding.detectorId) && entry.status !== 'fixed') this.entries.delete(id);
    }
    // "Do not warn me on this site" may have been chosen in another tab.
    if (isTrustedLookalike(settings, this.hostname)) {
      for (const entry of this.entries.values()) {
        if (entry.finding.detectorId === 'lookalike' && entry.status === 'open') entry.status = 'dismissed';
      }
    }
    this.run();
  }

  // --- what the popup and overlay can ask for -----------------------------

  getState(): PageState {
    return { hostname: this.hostname, paused: isPaused(this.settings, this.hostname), findings: this.views() };
  }

  fix(id: string): boolean {
    const done = this.applyOne(id);
    this.render();
    const title = this.titleOf(id);
    this.overlay?.announce(done ? S.saidFixed(title) : S.saidFixFailed);
    return done;
  }

  fixAll(): number {
    let fixed = 0;
    for (const [id, entry] of this.entries) {
      if (entry.status === 'open' && entry.finding.fix && this.applyOne(id)) fixed++;
    }
    this.render();
    this.overlay?.announce(S.saidFixedAll(fixed));
    return fixed;
  }

  undo(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.status !== 'fixed') return false;
    this.asOurselves(() => entry.undo?.());
    delete entry.undo;
    entry.status = 'open';
    this.render();
    this.overlay?.announce(S.saidUndone(this.titleOf(id)));
    this.schedule();
    return true;
  }

  dismiss(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.status !== 'open') return false;
    entry.status = 'dismissed';
    this.render();
    this.overlay?.announce(S.saidHidden(this.titleOf(id)));
    return true;
  }

  restoreDismissed(): void {
    for (const entry of this.entries.values()) {
      if (entry.status === 'dismissed') entry.status = 'open';
    }
    this.render();
    this.overlay?.announce(S.saidRestored);
  }

  show(id: string): void {
    this.overlay?.showOnPage(id);
  }

  togglePanel(): void {
    this.overlay?.togglePanel();
  }

  /** Opens the "Report this page" form. Works on pages with no findings too. */
  startReport(): boolean {
    if (!this.active) return false;
    this.ensureOverlay().update({ findings: this.views(), showBadges: this.settings.showBadges, banner: this.bannerFor(this.views()) });
    this.overlay?.openReport();
    return true;
  }

  /** Runs the detectors now. Normally they run on their own; tests call this. */
  runNow(): void {
    this.run();
  }

  // --- pause handling ------------------------------------------------------

  private applyPauseState(): void {
    if (isPaused(this.settings, this.hostname)) this.deactivate();
    else this.activate();
  }

  private activate(): void {
    if (this.active) return;
    this.active = true;
    const Observer = (this.view as Window & typeof globalThis).MutationObserver;
    this.observer = new Observer((records) => this.onMutations(records));
    this.observer.observe(this.doc.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
    this.syncRecorder();
    this.run();
  }

  /** Hands the page back: undoes every fix, removes the overlay, stops watching. */
  private deactivate(): void {
    this.active = false;
    this.syncRecorder();
    this.observer?.disconnect();
    this.observer = null;
    this.view.clearTimeout(this.timer);
    this.timer = 0;
    this.pendingSince = 0;
    this.asOurselves(() => {
      for (const entry of this.entries.values()) entry.undo?.();
    });
    this.entries.clear();
    this.bannerDismissed = false;
    this.overlay?.destroy();
    this.overlay = null;
    this.report(0);
  }

  /** Records only while the add-on is active here and the user switched recording on. */
  private syncRecorder(): void {
    const wanted = this.active && this.settings.recordActions && this.recorderFactory !== null;
    if (wanted && !this.recorder) {
      try {
        this.recorder = this.recorderFactory?.(this.doc, this.rules.report) ?? null;
      } catch {
        this.recorder = null;
      }
    } else if (!wanted && this.recorder) {
      this.recorder.stop();
      this.recorder = null;
    }
  }

  // --- detection loop ------------------------------------------------------

  private readonly onMutations = (records: MutationRecord[]): void => {
    for (const record of records) {
      const target = record.target.nodeType === 1 ? (record.target as Element) : record.target.parentElement;
      if (target && isOurs(target)) continue;
      if (record.type === 'childList' && onlyOurNodes(record)) continue;
      this.schedule();
      return;
    }
  };

  private readonly onUserEvent = (event: Event): void => {
    // Our own fixes click things too, and the browser marks the `change`
    // event that follows a scripted click as trusted. Those are not the user.
    if (!event.isTrusted || !this.active || this.acting) return;
    const target = event.target as Element | null;
    if (!target || target.nodeType !== 1 || isOurs(target)) return;
    if (event.type !== 'click') {
      // A `change` only tells us to look again. It is not proof of a human
      // choice: page scripts that tick a box also produce a trusted `change`.
      this.schedule();
      return;
    }

    // A real click (mouse, touch or keyboard) is the user's own choice:
    // remember what they touched, including the box behind a clicked label.
    const touched: Element[] = [target];
    const control = target.closest('input, [role="checkbox"], [role="switch"]');
    if (control) touched.push(control);
    const labelled = (target.closest('label') as HTMLLabelElement | null)?.control;
    if (labelled) touched.push(labelled);
    for (const el of touched) this.env.markTouched(el);

    // If they changed something a fix had changed, they have taken over.
    for (const [id, entry] of this.entries) {
      if (entry.status !== 'fixed' || entry.finding.fix?.kind !== 'uncheck') continue;
      const el = this.env.elementFor(id);
      if (el && touched.includes(el)) this.entries.delete(id);
    }
    this.schedule();
  };

  private readonly onVisibilityChange = (): void => {
    if (!this.doc.hidden && this.active) this.schedule();
  };

  /** Debounce with a floor (never too often) and a ceiling (never starved by a busy page). */
  private schedule(): void {
    if (!this.active) return;
    const { debounceMs, minIntervalMs } = this.rules.engine;
    const now = this.view.performance.now();
    if (this.pendingSince === 0) this.pendingSince = now;
    const earliest = this.lastRunAt + minIntervalMs;
    const latest = this.pendingSince + minIntervalMs * 2;
    const at = Math.max(earliest, Math.min(now + debounceMs, latest));
    this.view.clearTimeout(this.timer);
    this.timer = this.view.setTimeout(() => this.run(), Math.max(0, at - now));
  }

  private run(): void {
    this.view.clearTimeout(this.timer);
    this.timer = 0;
    this.pendingSince = 0;
    if (!this.active) return;
    this.lastRunAt = this.view.performance.now();

    const found = runDetectors(this.detectors, this.doc, {
      isEnabled: (id) => this.isEnabled(id),
      maxPerDetector: this.rules.engine.maxFindingsPerDetector,
      onError: (id, error) => this.hooks.onDetectorError?.(id, error),
    });
    this.reconcile(found);
    this.render();
  }

  private isEnabled(id: DetectorId): boolean {
    return this.settings.detectors[id] !== false && !this.disabledHere.has(id);
  }

  /** Merges a fresh detector run into what we already know and what the user did. */
  private reconcile(found: Finding[]): void {
    const seen = new Set<string>();
    for (const finding of found) {
      seen.add(finding.id);
      const entry = this.entries.get(finding.id);
      if (!entry) {
        // On a site the user chose to stay on, the address warning starts out hidden.
        const trusted = finding.detectorId === 'lookalike' && isTrustedLookalike(this.settings, this.hostname);
        this.entries.set(finding.id, {
          finding,
          status: trusted ? 'dismissed' : 'open',
          seq: this.seq++,
          excerpt: this.excerptFor(finding),
        });
        continue;
      }
      entry.finding = finding;
      if (entry.status === 'fixed' && !(finding.fix && FIX_LEAVES_PATTERN[finding.fix.kind])) {
        // The pattern is back: the page undid our fix. Say so honestly.
        entry.status = 'open';
        delete entry.undo;
      }
    }

    for (const [id, entry] of this.entries) {
      if (seen.has(id)) continue;
      // A fixed finding is no longer detected, by design. Keep it listed (with
      // Undo) for as long as its element is on the page.
      if (entry.status === 'fixed' && this.env.elementFor(id)) continue;
      this.entries.delete(id);
    }
  }

  private applyOne(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.status !== 'open' || !entry.finding.fix) return false;
    const el = this.elementOf(entry.finding);
    const fix = entry.finding.fix;
    const undo = el ? this.asOurselves(() => applyFix(el, fix)) : null;
    if (!undo) return false;
    entry.status = 'fixed';
    entry.undo = undo;
    return true;
  }

  // --- rendering -----------------------------------------------------------

  private views(): FindingView[] {
    return [...this.entries.values()]
      .sort((a, b) => a.seq - b.seq)
      .map((entry, index) => ({
        ...entry.finding,
        number: index + 1,
        title: this.titles.get(entry.finding.detectorId) ?? entry.finding.detectorId,
        excerpt: entry.excerpt,
        status: entry.status,
      }));
  }

  private render(): void {
    const findings = this.views();
    const open = findings.filter((f) => f.status === 'open').length;
    if (findings.length === 0 && !this.overlay) {
      // A clean page gets no overlay at all.
      this.report(0);
      return;
    }
    this.ensureOverlay().update({ findings, showBadges: this.settings.showBadges, banner: this.bannerFor(findings) });
    this.report(open);
  }

  private ensureOverlay(): Overlay {
    this.overlay ??= new Overlay(this.doc, this.overlayCallbacks, (id) => this.env.elementFor(id), {
      preview: (draft: ReportDraft) =>
        buildReport(draft, {
          doc: this.doc,
          rules: this.rules.report,
          findings: this.views(),
          app: { name: PRODUCT_NAME, version: this.appVersion },
          now: this.now,
          recording: () => this.recorder?.events() ?? null,
        }),
      save: (report: Report) => this.hooks.onSaveReport?.(report),
      capture: () => this.hooks.onCapture?.() ?? Promise.resolve(null),
      recordingSize: () => this.recorder?.size() ?? null,
    });
    return this.overlay;
  }

  /**
   * The warning banner is for high-confidence address warnings only. A "one
   * typo away" match is listed like any other finding. The banner never blocks
   * the page; closing it hides it until the next page load.
   */
  private bannerFor(findings: FindingView[]): BannerModel | null {
    if (this.bannerDismissed) return null;
    const lookalike = findings.find(
      (f) => f.detectorId === 'lookalike' && f.status === 'open' && f.severity === 'high',
    );
    if (!lookalike || isTrustedLookalike(this.settings, this.hostname)) return null;
    return { message: lookalike.plainExplanation, hostname: this.hostname };
  }

  private readonly overlayCallbacks: OverlayCallbacks = {
    onFix: (id) => void this.fix(id),
    onUndo: (id) => void this.undo(id),
    onDismiss: (id) => void this.dismiss(id),
    onRestoreDismissed: () => this.restoreDismissed(),
    onFixAll: () => void this.fixAll(),
    onOpenSettings: () => this.hooks.onOpenSettings?.(),
    onLeave: () => this.hooks.onLeavePage?.(),
    onDismissBanner: () => {
      this.bannerDismissed = true;
      this.render();
      this.overlay?.announce(S.saidBannerDismissed);
    },
    onStay: () => {
      for (const entry of this.entries.values()) {
        if (entry.finding.detectorId === 'lookalike' && entry.status === 'open') entry.status = 'dismissed';
      }
      this.hooks.onTrustSite?.(this.hostname);
      this.render();
    },
  };

  private report(open: number): void {
    if (open === this.lastCount) return;
    this.lastCount = open;
    this.hooks.onCount?.(open);
  }

  // --- helpers -------------------------------------------------------------

  /**
   * Runs a change we make to the page. While it runs, input events are not
   * counted as the user's. Fixes act synchronously, so a simple flag is enough.
   */
  private asOurselves<T>(change: () => T): T {
    this.acting = true;
    try {
      return change();
    } finally {
      this.acting = false;
    }
  }

  private elementOf(finding: Finding): Element | null {
    return this.env.elementFor(finding.id) ?? resolveSelector(this.doc, finding.elementSelector);
  }

  private titleOf(id: string): string {
    const entry = this.entries.get(id);
    return entry ? (this.titles.get(entry.finding.detectorId) ?? entry.finding.detectorId) : '';
  }

  /** A few words from the flagged element. Reads page text only, never typed input. */
  private excerptFor(finding: Finding): string {
    const el = this.elementOf(finding);
    if (!el || el === this.doc.documentElement) return '';
    const max = this.rules.engine.excerptLength;
    const isToggle = el.matches('input[type="checkbox"], [role="checkbox"], [role="switch"]');
    const text = (isToggle ? labelTextFor(el, 400) : '') || buttonLabel(el);
    return excerpt(text, max);
  }
}

function onlyOurNodes(record: MutationRecord): boolean {
  const nodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
  return (
    nodes.length > 0 &&
    nodes.every((node) => {
      if (node.nodeType !== 1) return false;
      const el = node as Element;
      return el.localName === OVERLAY_TAG || el.hasAttribute(ATTR_UI);
    })
  );
}
