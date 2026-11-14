import { PRODUCT_NAME } from '@/brand';
import { anchorRect, viewOf } from '@/lib/dom';
import { ATTR_UI, OVERLAY_TAG } from '@/lib/ns';
import { STRINGS as S } from '@/lib/strings';
import type { FindingView, Severity } from '@/types';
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
 *  - nothing here blocks the page, except the lookalike banner, which is a
 *    real modal (focus is trapped and the page behind is inert).
 */

export interface OverlayCallbacks {
  onFix(id: string): void;
  onUndo(id: string): void;
  onDismiss(id: string): void;
  onRestoreDismissed(): void;
  onFixAll(): void;
  onOpenSettings(): void;
  onLeave(): void;
  onStay(): void;
}

export interface BannerModel {
  message: string;
  hostname: string;
}

export interface OverlayModel {
  /** Every finding, whatever its status. */
  findings: FindingView[];
  showBadges: boolean;
  /** When set, the blocking lookalike banner is shown. */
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

const SEVERITY_ICON: Record<Severity, string> = { high: '▲', medium: '◆', low: '●' };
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

  private backdrop: HTMLElement | null = null;
  private model: OverlayModel = { findings: [], showBadges: true, banner: null };
  private panelOpen = false;
  private readonly badges = new Map<string, HTMLButtonElement>();
  private listSignature = '';
  private bannerSignature = '';
  private frame = 0;
  private interval = 0;
  private spotlightTimer = 0;
  private spotlightTarget: Element | null = null;
  private bodyWasInert: boolean | null = null;
  private destroyed = false;

  private readonly onViewportChange = () => this.schedulePosition();

  constructor(
    private readonly doc: Document,
    private readonly callbacks: OverlayCallbacks,
    /** Finds the page element a finding points at. */
    private readonly resolve: (findingId: string) => Element | null,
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
        this.el('button', { class: 'btn', type: 'button', 'data-action': 'settings' }, S.settings),
      ),
    );

    this.live = this.el('div', { class: 'vh', role: 'status', 'aria-live': 'polite' });
    this.spotlight = this.el('div', { class: 'spotlight', hidden: '' });

    this.root.append(this.badgeLayer, this.spotlight, this.launcher, this.panel, this.live);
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
    if (this.destroyed || this.backdrop) return;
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
    this.releasePage();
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
    const node = this.doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    node.append(...children);
    return node;
  }

  private icon(path: string, size: number): SVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = this.doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const shape = this.doc.createElementNS(ns, 'path');
    shape.setAttribute('d', path);
    shape.setAttribute('fill', 'currentColor');
    svg.append(shape);
    return svg;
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
      case 'leave':
        this.callbacks.onLeave();
        break;
      case 'stay':
        this.callbacks.onStay();
        break;
    }
  }

  private onKeydown(event: KeyboardEvent): void {
    if (this.backdrop) {
      if (event.key === 'Tab') this.trapTab(event);
    } else if (event.key === 'Escape' && this.panelOpen) {
      event.preventDefault();
      this.closePanel();
    }
    event.stopPropagation();
  }

  /** Keeps Tab inside the banner while it is open. */
  private trapTab(event: KeyboardEvent): void {
    if (!this.backdrop) return;
    const buttons = Array.from(this.backdrop.querySelectorAll('button'));
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (!first || !last) return;
    const active = this.shadow.activeElement;
    if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (!active || !this.backdrop.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  // --- rendering -----------------------------------------------------------

  private syncBadges(): void {
    const wanted = new Map<string, FindingView>();
    if (this.model.showBadges && !this.backdrop) {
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
    this.launcher.hidden = total === 0 || this.panelOpen || this.backdrop !== null;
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

    const signature = JSON.stringify(
      visible.map((f) => [f.id, f.number, f.status, f.title, f.severity, f.plainExplanation, f.excerpt, f.fix?.label ?? '']),
    );
    if (signature === this.listSignature) return;
    this.listSignature = signature;

    const focusedKey = this.shadow.activeElement?.getAttribute('data-key') ?? null;
    this.list.replaceChildren(...visible.map((finding) => this.renderItem(finding)));
    if (focusedKey) this.restoreFocus(focusedKey);
  }

  private renderItem(finding: FindingView): HTMLElement {
    const titleId = `title-${finding.id}`;
    const action = (name: string, label: string, primary = false) =>
      this.el(
        'button',
        {
          class: primary ? 'btn btn-primary' : 'btn',
          type: 'button',
          'data-action': name,
          'data-id': finding.id,
          'data-key': `${finding.id}:${name}`,
          // The heading says which finding this button belongs to.
          'aria-describedby': titleId,
        },
        label,
      );

    const item = this.el('li', { class: 'item', 'data-finding': finding.id });
    item.append(
      this.el(
        'h3',
        { class: 'item-title', id: titleId, tabindex: '-1', 'data-key': `${finding.id}:title` },
        this.el('span', { class: 'num' }, String(finding.number)),
        this.el('span', {}, finding.title),
      ),
      this.el(
        'p',
        { class: `severity sev-${finding.severity}` },
        this.el('span', { 'aria-hidden': 'true' }, SEVERITY_ICON[finding.severity]),
        S.severity[finding.severity],
      ),
      this.el('p', { class: 'explain' }, finding.plainExplanation),
    );
    if (finding.excerpt) {
      item.append(
        this.el('p', { class: 'excerpt' }, this.el('span', { class: 'vh' }, `${S.onThePage} `), `“${finding.excerpt}”`),
      );
    }
    if (finding.status === 'fixed') {
      item.append(this.el('p', { class: 'state' }, this.el('span', { 'aria-hidden': 'true' }, '✓'), S.fixed));
    } else if (!finding.fix) {
      item.append(this.el('p', { class: 'note' }, S.noFix));
    }

    const actions = this.el('div', { class: 'actions' });
    if (finding.status === 'fixed') {
      actions.append(action('undo', S.undo));
    } else if (finding.fix) {
      actions.append(action('fix', finding.fix.label, true));
    }
    if (finding.detectorId !== 'lookalike') actions.append(action('show', S.showOnPage));
    if (finding.status === 'open') actions.append(action('dismiss', S.hide));
    item.append(actions);
    return item;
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
    const banner = this.model.banner;
    const signature = banner ? JSON.stringify(banner) : '';
    if (signature === this.bannerSignature) return;
    this.bannerSignature = signature;

    this.backdrop?.remove();
    this.backdrop = null;
    this.releasePage();
    if (!banner) return;

    if (this.panelOpen) this.closePanel(false);
    const leave = this.el('button', { class: 'btn btn-primary', type: 'button', 'data-action': 'leave' }, S.bannerLeave);
    const stay = this.el('button', { class: 'btn', type: 'button', 'data-action': 'stay' }, S.bannerStay);
    this.backdrop = this.el(
      'div',
      { class: 'backdrop' },
      this.el(
        'div',
        {
          class: 'banner',
          role: 'alertdialog',
          'aria-modal': 'true',
          'aria-labelledby': 'banner-title',
          'aria-describedby': 'banner-message',
        },
        this.el('h2', { class: 'banner-title', id: 'banner-title' }, this.icon(ICON_WARNING, 26), S.bannerTitle),
        this.el('p', { class: 'banner-message', id: 'banner-message' }, banner.message),
        this.el('p', { class: 'banner-host' }, banner.hostname),
        this.el('p', { class: 'banner-note' }, S.bannerNote(PRODUCT_NAME)),
        this.el('div', { class: 'banner-actions' }, leave, stay),
      ),
    );
    this.root.append(this.backdrop);
    this.blockPage();
    // Focus starts on the safe choice.
    leave.focus();
  }

  /** The banner is modal: the page behind it must not be reachable. */
  private blockPage(): void {
    const body = this.doc.body;
    if (!body || this.bodyWasInert !== null) return;
    this.bodyWasInert = body.inert;
    body.inert = true;
  }

  private releasePage(): void {
    const body = this.doc.body;
    if (body && this.bodyWasInert !== null) body.inert = this.bodyWasInert;
    this.bodyWasInert = null;
  }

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

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
