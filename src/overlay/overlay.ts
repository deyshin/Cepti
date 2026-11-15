import { PRODUCT_NAME } from '@/brand';
import { anchorRect, isOurs, viewOf } from '@/lib/dom';
import { ATTR_UI, OVERLAY_TAG } from '@/lib/ns';
import { STRINGS as S } from '@/lib/strings';
import { selectorFor } from '@/lib/selector';
import { REPORT_REASONS, type Report, type ReportDraft, type ReportReason } from '@/report/report';
import type { FindingView } from '@/types';
import { createFindingItem, findingsSignature, h, svgIcon } from './finding-item';
import { overlayCss } from './styles';

/**
 * The on-page UI: numbered badges pinned to flagged elements, a launcher, a
 * side panel that lists the findings, and the lookalike-domain banner.
 *
 * It lives in a shadow root so page CSS cannot break it, and it is built with
 * `createElement`/`textContent` only, so page text is never parsed as HTML.
 *
 * Accessibility contract (WCAG 2.2 AA):
 *  - badges are buttons with accessible names; the panel is a named region;
 *  - everything works from the keyboard; Escape closes the panel and returns
 *    focus to where it came from;
 *  - nothing here blocks the page. The lookalike banner is a non-modal
 *    warning: it is announced (role="alert"), takes no focus, traps nothing,
 *    and closes with its Dismiss button or Escape.
 */

export interface OverlayCallbacks {
  onFix(id: string): void;
  onUndo(id: string): void;
  onDismiss(id: string): void;
  onRestoreDismissed(): void;
  onFixAll(): void;
  onOpenSettings(): void;
  onLeave(): void;
  /** Close the address warning for this page load. */
  onDismissBanner(): void;
  /** Never warn about this site again. */
  onStay(): void;
}

/** Builds and saves reports. The overlay only shows the form. */
export interface ReportApi {
  preview(draft: ReportDraft): Report;
  save(report: Report): void;
  /** A picture of the visible page as a data URL, or null if it cannot be taken. */
  capture(): Promise<string | null>;
  /** Events in the recording so far, or null when nothing is being recorded. */
  recordingSize(): number | null;
}

export interface BannerModel {
  message: string;
  hostname: string;
}

export interface OverlayModel {
  /** Every finding, whatever its status. */
  findings: FindingView[];
  showBadges: boolean;
  /** When set, the lookalike warning banner is shown. */
  banner: BannerModel | null;
}

const HOST_STYLE = [
  'all: initial',
  'position: fixed',
  'top: 0',
  'left: 0',
  'width: 0',
  'height: 0',
  'display: block',
  'z-index: 2147483647',
  'pointer-events: none',
]
  .map((declaration) => `${declaration} !important`)
  .join('; ');

const BADGE_SIZE = 26;
const BADGE_GAP = 4;
const SPOTLIGHT_MS = 1800;

const ICON_SHIELD = 'M12 2 4 5v6c0 5 3.4 9.3 8 11 4.6-1.7 8-6 8-11V5l-8-3Zm-1 13.6-3.3-3.3 1.4-1.4 1.9 1.9 4.3-4.3 1.4 1.4-5.7 5.7Z';
const ICON_WARNING = 'M12 2.5 1 21.5h22L12 2.5Zm-1 7h2v6h-2v-6Zm0 8h2v2h-2v-2Z';
const ICON_CLOSE = 'm6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z';

export class Overlay {
  readonly host: HTMLElement;

  private readonly view: Window;
  private readonly shadow: ShadowRoot;
  private readonly root: HTMLElement;
  private readonly badgeLayer: HTMLElement;
  private readonly launcher: HTMLButtonElement;
  private readonly launcherText: HTMLElement;
  private readonly panel: HTMLElement;
  private readonly panelTitle: HTMLElement;
  private readonly list: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly fixAllButton: HTMLButtonElement;
  private readonly showHiddenButton: HTMLButtonElement;
  private readonly live: HTMLElement;
  private readonly spotlight: HTMLElement;

  private banner: HTMLElement | null = null;
  private reportBox: HTMLElement | null = null;
  private reportDraft: ReportDraft = emptyDraft();
  private picking = false;
  private readonly pickBox: HTMLElement;
  private readonly pickHint: HTMLElement;
  private model: OverlayModel = { findings: [], showBadges: true, banner: null };
  private panelOpen = false;
  private readonly badges = new Map<string, HTMLButtonElement>();
  private listSignature = '';
  private bannerSignature = '';
  private frame = 0;
  private interval = 0;
  private spotlightTimer = 0;
  private spotlightTarget: Element | null = null;
  private destroyed = false;

  private readonly onViewportChange = () => this.schedulePosition();

  constructor(
    private readonly doc: Document,
    private readonly callbacks: OverlayCallbacks,
    /** Finds the page element a finding points at. */
    private readonly resolve: (findingId: string) => Element | null,
    private readonly report?: ReportApi,
  ) {
    this.view = viewOf(doc);

    this.host = doc.createElement(OVERLAY_TAG);
    this.host.setAttribute(ATTR_UI, 'overlay');
    this.host.style.cssText = HOST_STYLE;
    this.shadow = this.host.attachShadow({ mode: 'open' });
    this.adoptStyles();

    this.root = this.el('div', { class: 'root' });
    this.badgeLayer = this.el('div', { class: 'badges' });

    this.launcherText = this.el('span');
    this.launcher = this.el(
      'button',
      { class: 'launcher', type: 'button', 'data-action': 'open-panel', 'aria-expanded': 'false', hidden: '' },
      this.icon(ICON_SHIELD, 20),
      this.launcherText,
    );

    this.panelTitle = this.el('h2', { class: 'panel-title', id: 'panel-title', tabindex: '-1' });
    this.list = this.el('ol', { class: 'list', role: 'list' });
    this.empty = this.el('p', { class: 'empty', hidden: '' }, S.panelEmpty);
    this.fixAllButton = this.el('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'fix-all' });
    this.showHiddenButton = this.el('button', {
      class: 'btn',
      type: 'button',
      'data-action': 'show-hidden',
      hidden: '',
    });
    this.panel = this.el(
      'section',
      { class: 'panel', role: 'region', 'aria-labelledby': 'panel-title', hidden: '' },
      this.el(
        'div',
        { class: 'panel-head' },
        this.el('div', { class: 'panel-head-text' }, this.panelTitle, this.el('p', { class: 'panel-intro' }, S.panelIntro)),
        this.el(
          'button',
          { class: 'btn btn-icon', type: 'button', 'data-action': 'close-panel', 'aria-label': S.closePanelLabel },
          this.icon(ICON_CLOSE, 18),
        ),
      ),
      this.el('div', { class: 'panel-body' }, this.list, this.empty),
      this.el(
        'div',
        { class: 'panel-foot' },
        this.fixAllButton,
        this.showHiddenButton,
        this.el('span', { class: 'spacer' }),
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'report' }, S.reportOpen),
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'settings' }, S.settings),
      ),
    );

    this.live = this.el('div', { class: 'vh', role: 'status', 'aria-live': 'polite' });
    this.spotlight = this.el('div', { class: 'spotlight', hidden: '' });

    this.pickBox = this.el('div', { class: 'pick-box', hidden: '' });
    this.pickHint = this.el('p', { class: 'pick-hint', hidden: '' }, S.reportPickHint);
    this.root.append(this.badgeLayer, this.spotlight, this.pickBox, this.launcher, this.panel, this.pickHint, this.live);
    this.shadow.append(this.root);

    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('keydown', (event) => this.onKeydown(event));
    // Keep our keys and clicks away from page-level shortcuts and
    // "click outside to close" handlers.
    for (const type of ['keyup', 'keypress', 'click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) {
      this.root.addEventListener(type, (event) => event.stopPropagation());
    }

    this.view.addEventListener('scroll', this.onViewportChange, { capture: true, passive: true });
    this.view.addEventListener('resize', this.onViewportChange, { passive: true });

    this.mount();
  }

  // --- public API ----------------------------------------------------------

  /** Shows the given state. Cheap to call often: the DOM only changes when the state did. */
  update(model: OverlayModel): void {
    if (this.destroyed) return;
    this.model = model;
    this.mount();
    this.syncBanner();
    this.syncBadges();
    this.syncLauncher();
    if (this.panelOpen) this.syncPanel();
    this.schedulePosition();
  }

  get isPanelOpen(): boolean {
    return this.panelOpen;
  }

  /** Opens the panel and moves focus into it (to one finding, if given). */
  openPanel(focusFindingId?: string): void {
    if (this.destroyed) return;
    this.panelOpen = true;
    this.panel.hidden = false;
    this.listSignature = '';
    this.syncPanel();
    this.syncLauncher();
    const target =
      (focusFindingId && this.byKey(`${focusFindingId}:title`)) || this.panelTitle;
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
  }

  closePanel(returnFocus = true): void {
    if (!this.panelOpen) return;
    this.panelOpen = false;
    this.panel.hidden = true;
    this.syncLauncher();
    if (returnFocus && !this.launcher.hidden) this.launcher.focus();
  }

  togglePanel(): void {
    if (this.panelOpen) this.closePanel();
    else this.openPanel();
  }

  /** Tells screen-reader users what just happened. */
  announce(message: string): void {
    // Changing the text even when the words repeat makes it get read again.
    this.live.textContent = this.live.textContent === message ? `${message}​` : message;
  }

  /** Scrolls a finding's element into view and outlines it for a moment. */
  showOnPage(id: string): void {
    const finding = this.model.findings.find((f) => f.id === id);
    const target = this.resolve(id);
    if (!finding || !target || !anchorRect(target)) {
      this.announce(S.saidNotOnScreen);
      return;
    }
    const reduceMotion = this.view.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    this.spotlightTarget = target;
    this.spotlight.hidden = false;
    this.view.clearTimeout(this.spotlightTimer);
    this.spotlightTimer = this.view.setTimeout(() => {
      this.spotlightTarget = null;
      this.spotlight.hidden = true;
    }, SPOTLIGHT_MS);
    this.schedulePosition();
    this.announce(S.saidShown(finding.number));
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.view.removeEventListener('scroll', this.onViewportChange, { capture: true });
    this.view.removeEventListener('resize', this.onViewportChange);
    this.view.cancelAnimationFrame(this.frame);
    this.view.clearInterval(this.interval);
    this.view.clearTimeout(this.spotlightTimer);
    this.stopPicking();
    this.host.remove();
  }

  // --- setup ---------------------------------------------------------------

  private mount(): void {
    if (!this.host.isConnected) this.doc.documentElement.append(this.host);
  }

  private adoptStyles(): void {
    try {
      // Constructed in the document's own realm; sheets cannot be shared across documents.
      const Sheet = (this.view as Window & typeof globalThis).CSSStyleSheet;
      const sheet = new Sheet();
      sheet.replaceSync(overlayCss);
      this.shadow.adoptedStyleSheets = [sheet];
    } catch {
      const style = this.doc.createElement('style');
      style.textContent = overlayCss;
      this.shadow.append(style);
    }
  }

  private el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attributes: Record<string, string> = {},
    ...children: (Node | string)[]
  ): HTMLElementTagNameMap[K] {
    return h(this.doc, tag, attributes, ...children);
  }

  private icon(path: string, size: number): SVGElement {
    return svgIcon(this.doc, path, size);
  }

  // --- events --------------------------------------------------------------

  private onClick(event: Event): void {
    const target = (event.target as Element | null)?.closest?.('[data-action]');
    if (!target || (target as HTMLButtonElement).disabled) return;
    const action = target.getAttribute('data-action');
    const id = target.getAttribute('data-id') ?? '';
    switch (action) {
      case 'open-panel':
        this.openPanel();
        break;
      case 'badge':
        this.openPanel(id);
        break;
      case 'close-panel':
        this.closePanel();
        break;
      case 'fix':
        this.callbacks.onFix(id);
        break;
      case 'undo':
        this.callbacks.onUndo(id);
        break;
      case 'dismiss':
        this.callbacks.onDismiss(id);
        break;
      case 'show':
        this.showOnPage(id);
        break;
      case 'fix-all':
        this.callbacks.onFixAll();
        if (this.fixAllButton.disabled) this.panelTitle.focus();
        break;
      case 'show-hidden':
        this.callbacks.onRestoreDismissed();
        if (this.showHiddenButton.hidden) this.panelTitle.focus();
        break;
      case 'settings':
        this.callbacks.onOpenSettings();
        break;
      case 'report':
        this.openReport();
        break;
      case 'report-pick':
        this.startPicking();
        break;
      case 'report-save':
        this.saveReport();
        break;
      case 'report-cancel':
        this.closeReport();
        break;
      case 'leave':
        this.callbacks.onLeave();
        break;
      case 'dismiss-banner':
        this.callbacks.onDismissBanner();
        break;
      case 'stay':
        this.callbacks.onStay();
        break;
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      const active = this.shadow.activeElement;
      if (this.banner && active && this.banner.contains(active)) {
        event.preventDefault();
        this.callbacks.onDismissBanner();
      } else if (this.reportBox && !this.reportBox.hidden && this.reportBox.contains(active)) {
        event.preventDefault();
        this.closeReport();
      } else if (this.panelOpen) {
        event.preventDefault();
        this.closePanel();
      }
    }
    event.stopPropagation();
  }

  // --- rendering -----------------------------------------------------------

  private syncBadges(): void {
    const wanted = new Map<string, FindingView>();
    if (this.model.showBadges) {
      for (const finding of this.model.findings) {
        // The lookalike finding is about the address, not one element.
        if (finding.status === 'open' && finding.detectorId !== 'lookalike') wanted.set(finding.id, finding);
      }
    }
    for (const [id, badge] of this.badges) {
      if (!wanted.has(id)) {
        badge.remove();
        this.badges.delete(id);
      }
    }
    for (const [id, finding] of wanted) {
      let badge = this.badges.get(id);
      if (!badge) {
        badge = this.el('button', { class: 'badge', type: 'button', 'data-action': 'badge', 'data-id': id, hidden: '' });
        this.badges.set(id, badge);
        this.badgeLayer.append(badge);
      }
      const number = String(finding.number);
      if (badge.textContent !== number) badge.textContent = number;
      const label = S.badgeLabel(finding.number, finding.title);
      if (badge.getAttribute('aria-label') !== label) badge.setAttribute('aria-label', label);
    }

    this.view.clearInterval(this.interval);
    this.interval = 0;
    if (this.badges.size > 0) {
      // Layout shifts (images loading, fonts swapping) fire no event we can hear.
      this.interval = this.view.setInterval(() => this.positionNow(), 500);
    }
  }

  private syncLauncher(): void {
    const total = this.model.findings.length;
    const open = this.model.findings.filter((f) => f.status === 'open').length;
    this.launcher.hidden = total === 0 || this.panelOpen;
    this.launcherText.textContent = open > 0 ? S.findings(open) : S.noOpenFindings;
    this.launcher.setAttribute('aria-label', S.launcherLabel(PRODUCT_NAME, open));
    this.launcher.setAttribute('aria-expanded', String(this.panelOpen));
  }

  private syncPanel(): void {
    const visible = this.model.findings.filter((f) => f.status !== 'dismissed');
    const open = visible.filter((f) => f.status === 'open');
    const dismissed = this.model.findings.length - visible.length;
    const fixable = open.filter((f) => f.fix).length;

    this.panelTitle.textContent = S.panelTitle(PRODUCT_NAME, open.length);
    this.fixAllButton.textContent = S.fixAll(fixable);
    this.fixAllButton.disabled = fixable === 0;
    this.showHiddenButton.hidden = dismissed === 0;
    this.showHiddenButton.textContent = S.showHidden(dismissed);
    this.empty.hidden = visible.length > 0;

    const signature = findingsSignature(visible);
    if (signature === this.listSignature) return;
    this.listSignature = signature;

    const focusedKey = this.shadow.activeElement?.getAttribute('data-key') ?? null;
    this.list.replaceChildren(...visible.map((finding) => createFindingItem(this.doc, finding)));
    if (focusedKey) this.restoreFocus(focusedKey);
  }

  /** After a re-render, puts focus back on the same control, or the nearest thing to it. */
  private restoreFocus(previousKey: string): void {
    if (this.shadow.activeElement) return;
    const id = previousKey.slice(0, previousKey.lastIndexOf(':'));
    const candidates = [previousKey, `${id}:undo`, `${id}:fix`, `${id}:title`];
    for (const key of candidates) {
      const node = this.byKey(key);
      if (node) {
        node.focus();
        return;
      }
    }
    this.panelTitle.focus();
  }

  private byKey(key: string): HTMLElement | null {
    for (const node of Array.from(this.panel.querySelectorAll<HTMLElement>('[data-key]'))) {
      if (node.getAttribute('data-key') === key) return node;
    }
    return null;
  }

  private syncBanner(): void {
    const model = this.model.banner;
    const signature = model ? JSON.stringify(model) : '';
    if (signature === this.bannerSignature) return;
    this.bannerSignature = signature;

    const hadFocus = this.banner !== null && this.banner.contains(this.shadow.activeElement);
    this.banner?.remove();
    this.banner = null;
    if (!model) {
      // Focus was on a button that is gone now: put it somewhere sensible.
      if (hadFocus && !this.launcher.hidden) this.launcher.focus();
      return;
    }

    // Not a dialog: the page stays usable, focus is not moved and nothing is
    // trapped. The text sits in a role="alert" so it is read out on arrival.
    this.banner = this.el(
      'section',
      { class: 'banner', role: 'region', 'aria-label': S.bannerRegionLabel },
      this.el(
        'div',
        { class: 'banner-text', role: 'alert' },
        this.el('h2', { class: 'banner-title' }, this.icon(ICON_WARNING, 22), S.bannerTitle),
        this.el('p', { class: 'banner-message' }, model.message),
      ),
      this.el('p', { class: 'banner-host' }, model.hostname),
      this.el('p', { class: 'banner-note' }, S.bannerNote(PRODUCT_NAME)),
      this.el(
        'div',
        { class: 'banner-actions' },
        this.el('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'leave' }, S.bannerLeave),
        this.el(
          'button',
          { class: 'btn', type: 'button', 'data-action': 'dismiss-banner', 'aria-label': S.bannerDismissLabel },
          S.bannerDismiss,
        ),
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'stay' }, S.bannerStay),
      ),
    );
    this.root.append(this.banner);
  }

  // --- report this page --------------------------------------------------------

  /** Opens the report form: reason, note, an optional pointer at the page, and a full preview. */
  openReport(): void {
    if (this.destroyed || !this.report) return;
    if (this.panelOpen) this.closePanel(false);
    this.reportDraft = emptyDraft();
    this.renderReport();
    this.reportBox?.querySelector<HTMLElement>('h2')?.focus();
  }

  private closeReport(): void {
    this.stopPicking();
    this.reportBox?.remove();
    this.reportBox = null;
    if (!this.launcher.hidden) this.launcher.focus();
  }

  private renderReport(): void {
    const draft = this.reportDraft;
    const reasons = REPORT_REASONS.map((reason) => {
      const input = this.el('input', { type: 'radio', name: 'reason', id: `reason-${reason}`, 'data-reason': reason });
      input.checked = draft.reason === reason;
      return this.el('p', { class: 'opt' }, input, this.el('label', { for: `reason-${reason}` }, S.reportReasons[reason]));
    });
    const note = this.el('textarea', { id: 'report-note', rows: '3', 'aria-describedby': 'report-note-help' });
    note.value = draft.note; // lint-allow: no-typed-values
    const wordsBox = this.el('input', { type: 'checkbox', id: 'report-words', 'aria-describedby': 'report-words-help' });
    wordsBox.checked = draft.includeWords;
    const shotBox = this.el('input', { type: 'checkbox', id: 'report-shot', 'aria-describedby': 'report-shot-help' });
    shotBox.checked = draft.screenshot !== null;
    const shotNote = this.el('p', { class: 'note', id: 'report-shot-help' }, S.reportShotHelp);
    const thumb = this.el('img', { class: 'report-thumb', alt: S.reportShotAlt, hidden: '' });
    const recorded = this.report?.recordingSize() ?? null;
    const recordBox = this.el('input', { type: 'checkbox', id: 'report-rec', 'aria-describedby': 'report-rec-help' });
    recordBox.checked = draft.includeRecording;
    shotBox.addEventListener('change', () => {
      if (!shotBox.checked) {
        draft.screenshot = null;
        return;
      }
      void this.takePicture().then((dataUrl) => {
        draft.screenshot = dataUrl;
        shotBox.checked = dataUrl !== null;
        shotNote.textContent = dataUrl ? S.reportShotHelp : S.reportShotFailed;
        if (!dataUrl) this.announce(S.reportShotFailed);
        refresh();
      });
    });
    const preview = this.el('pre', { class: 'report-preview', tabindex: '0', role: 'group', 'aria-label': S.reportPreviewLabel });
    const picked = this.el('p', { class: 'note', role: 'status' });

    const refresh = () => {
      // This is the add-on's own form, not the page: the note is the user's own message.
      draft.note = note.value; // lint-allow: no-typed-values
      draft.includeWords = wordsBox.checked;
      const chosen = box.querySelector<HTMLInputElement>('input[name="reason"]:checked');
      draft.reason = (chosen?.getAttribute('data-reason') as ReportReason | null) ?? draft.reason;
      picked.textContent = draft.element?.isConnected ? S.reportPicked(selectorFor(draft.element)) : S.reportNotPicked;
      draft.includeRecording = recordBox.checked;
      thumb.hidden = draft.screenshot === null;
      if (draft.screenshot) thumb.src = draft.screenshot;
      // The two heavy parts are named in the preview, not printed: megabytes of text help nobody.
      const light = this.report?.preview({ ...draft, screenshot: null, includeRecording: false });
      preview.textContent = JSON.stringify(
        {
          ...light,
          screenshot: draft.screenshot ? S.reportShotSummary(Math.round((draft.screenshot.length * 0.75) / 1024)) : null,
          recording: draft.includeRecording && recorded ? S.reportRecordingSummary(this.report?.recordingSize() ?? 0) : null,
        },
        null,
        2,
      );
    };

    const box = this.el(
      'section',
      { class: 'report', role: 'region', 'aria-labelledby': 'report-title' },
      this.el('h2', { class: 'panel-title', id: 'report-title', tabindex: '-1' }, S.reportTitle),
      this.el('p', { class: 'panel-intro' }, S.reportIntro),
      this.el('fieldset', { class: 'report-set' }, this.el('legend', {}, S.reportReasonLegend), ...reasons),
      this.el('label', { class: 'report-label', for: 'report-note' }, S.reportNoteLabel),
      note,
      this.el('p', { class: 'note', id: 'report-note-help' }, S.reportNoteHelp),
      this.el(
        'p',
        { class: 'actions' },
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'report-pick' }, draft.element ? S.reportPickAgain : S.reportPick),
      ),
      picked,
      this.el('p', { class: 'opt' }, wordsBox, this.el('label', { for: 'report-words' }, S.reportWords)),
      this.el('p', { class: 'note', id: 'report-words-help' }, S.reportWordsHelp),
      this.el('p', { class: 'opt' }, shotBox, this.el('label', { for: 'report-shot' }, S.reportShot)),
      shotNote,
      thumb,
      ...(recorded !== null
        ? [
            this.el('p', { class: 'opt' }, recordBox, this.el('label', { for: 'report-rec' }, S.reportRecording)),
            this.el('p', { class: 'note', id: 'report-rec-help' }, S.reportRecordingHelp),
          ]
        : [this.el('p', { class: 'note' }, S.reportRecordingOff)]),
      this.el('h3', { class: 'report-label' }, S.reportPreviewLabel),
      preview,
      this.el(
        'div',
        { class: 'panel-foot' },
        this.el('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'report-save' }, S.reportSave),
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'report-cancel' }, S.reportCancel),
      ),
    );
    box.addEventListener('input', refresh);
    box.addEventListener('change', refresh);
    this.reportBox?.remove();
    this.reportBox = box;
    this.root.append(box);
    refresh();
  }

  /** Takes the picture with this add-on's own interface out of the way. */
  private async takePicture(): Promise<string | null> {
    if (!this.report) return null;
    const frame = () => new Promise<void>((done) => this.view.requestAnimationFrame(() => done()));
    this.host.style.setProperty('visibility', 'hidden', 'important');
    try {
      await frame();
      await frame();
      return await this.report.capture();
    } catch {
      return null;
    } finally {
      this.host.style.removeProperty('visibility');
    }
  }

  private saveReport(): void {
    if (!this.report) return;
    this.report.save(this.report.preview(this.reportDraft));
    this.closeReport();
    this.announce(S.saidReportSaved);
  }

  /**
   * Lets the user point at part of the page. The form steps aside; the next
   * click on the page (or Enter on the focused element) marks it. That one
   * click is not passed on to the page. Escape cancels.
   */
  private startPicking(): void {
    if (this.picking || !this.reportBox) return;
    this.picking = true;
    this.reportBox.hidden = true;
    this.pickHint.hidden = false;
    this.announce(S.reportPickHint);
    this.doc.addEventListener('mousemove', this.onPickMove, true);
    this.doc.addEventListener('click', this.onPickClick, true);
    this.doc.addEventListener('keydown', this.onPickKey, true);
  }

  private stopPicking(): void {
    if (!this.picking) return;
    this.picking = false;
    this.pickHint.hidden = true;
    this.pickBox.hidden = true;
    this.doc.removeEventListener('mousemove', this.onPickMove, true);
    this.doc.removeEventListener('click', this.onPickClick, true);
    this.doc.removeEventListener('keydown', this.onPickKey, true);
  }

  private finishPicking(element: Element | null): void {
    this.stopPicking();
    if (!this.reportBox) return;
    if (element) this.reportDraft.element = element;
    else this.announce(S.saidPickCancelled);
    this.renderReport();
    this.reportBox.querySelector<HTMLElement>('[data-action="report-pick"]')?.focus();
  }

  private outline(target: Element | null): void {
    const rect = target && !isOurs(target) ? target.getBoundingClientRect() : null;
    this.pickBox.hidden = !rect;
    if (!rect) return;
    this.pickBox.style.transform = `translate(${Math.round(rect.left)}px, ${Math.round(rect.top)}px)`;
    this.pickBox.style.width = `${Math.round(rect.width)}px`;
    this.pickBox.style.height = `${Math.round(rect.height)}px`;
  }

  private readonly onPickMove = (event: Event): void => {
    this.outline(event.target as Element | null);
  };

  private readonly onPickClick = (event: Event): void => {
    const target = event.target as Element | null;
    if (!target || target.nodeType !== 1 || isOurs(target)) return;
    event.preventDefault();
    event.stopPropagation();
    this.finishPicking(target);
  };

  private readonly onPickKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.finishPicking(null);
    } else if (event.key === 'Enter') {
      const focused = this.doc.activeElement;
      if (!focused || focused === this.doc.body || isOurs(focused)) return;
      event.preventDefault();
      event.stopPropagation();
      this.finishPicking(focused);
    } else if (event.key === 'Tab') {
      this.view.setTimeout(() => this.outline(this.doc.activeElement), 0);
    }
  };

  // --- positioning ---------------------------------------------------------

  private schedulePosition(): void {
    if (this.frame || this.destroyed) return;
    this.frame = this.view.requestAnimationFrame(() => {
      this.frame = 0;
      this.positionNow();
      // Follow the element while a smooth scroll is still moving it.
      if (this.spotlightTarget) this.schedulePosition();
    });
  }

  private positionNow(): void {
    if (this.destroyed) return;
    const width = this.view.innerWidth;
    const height = this.view.innerHeight;

    for (const [id, badge] of this.badges) {
      const target = this.resolve(id);
      const rect = target ? anchorRect(target) : null;
      const onScreen = rect && rect.bottom > 0 && rect.top < height && rect.right > 0 && rect.left < width;
      if (!rect || !onScreen) {
        badge.hidden = true;
        continue;
      }
      // Just left of the element, level with its first line, so the badge does
      // not cover the words it points at. If there is no room on the left, it
      // straddles the top-left corner instead.
      const beside = rect.left - BADGE_SIZE - BADGE_GAP;
      const x = clamp(beside >= 2 ? beside : rect.left - BADGE_SIZE / 2, 2, width - BADGE_SIZE - 2);
      const firstLine = Math.min(rect.height, BADGE_SIZE + 2);
      const y = clamp(rect.top + firstLine / 2 - BADGE_SIZE / 2, 2, height - BADGE_SIZE - 2);
      badge.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      badge.hidden = false;
    }

    if (this.spotlightTarget) {
      const rect = anchorRect(this.spotlightTarget);
      if (rect) {
        const pad = 6;
        this.spotlight.style.transform = `translate(${Math.round(rect.left - pad)}px, ${Math.round(rect.top - pad)}px)`;
        this.spotlight.style.width = `${Math.round(rect.width + pad * 2)}px`;
        this.spotlight.style.height = `${Math.round(rect.height + pad * 2)}px`;
      }
    }
  }
}

function emptyDraft(): ReportDraft {
  return { reason: 'deceptive', note: '', element: null, includeWords: false, screenshot: null, includeRecording: false };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
