/**
 * The bar on a page while it is recorded for a help request.
 *
 * It says the tab is being recorded, how long for, and has the Stop button.
 * It sits in the bottom left corner in its own shadow root, after everything
 * else on the page (so it comes last when tabbing), never takes focus on its
 * own, and says once, politely, that recording started. When the page's
 * focused element is under it, it moves to the top left corner, so it never
 * hides what the keyboard is on. It is in the recording too: the requester
 * sees what the viewer will see.
 *
 * After the recording, the toolbar popup opens again to show it. Where the
 * browser won't open it by itself, the bar becomes a note saying where the
 * recording is, with a Close button.
 */
import { ATTR_UI, RECORDING_BAR_TAG } from '@/lib/ns';
import type { RecordStatus } from '@/lib/messages';
import { HELP_STRINGS as S } from '@/lib/strings';
import { h } from './finding-item';
import { BADGE } from './tokens';

/** Space between the bar and the edges of the window, in CSS pixels. */
const EDGE = 16;

function hostStyle(atTop: boolean): string {
  return [
    'all: initial',
    'position: fixed',
    `left: ${EDGE}px`,
    atTop ? `top: ${EDGE}px` : `bottom: ${EDGE}px`,
    'display: block',
    'z-index: 2147483647',
  ]
    .map((declaration) => `${declaration} !important`)
    .join('; ');
}

/** The focused element, looking into open shadow roots. */
function focusedElement(doc: Document): Element | null {
  let element = doc.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

const CSS = /* css */ `
.bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  max-width: calc(100vw - 32px);
  padding: 8px 8px 8px 14px;
  border: 2px solid ${BADGE.ring};
  border-radius: 12px;
  background: ${BADGE.fill};
  color: ${BADGE.text};
  box-shadow: 0 0 0 1px ${BADGE.fill}, 0 6px 18px rgba(0, 0, 0, 0.35);
  font: 600 14px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  text-align: left;
  direction: ltr;
}
.dot {
  flex: none;
  width: 12px;
  height: 12px;
  border-radius: 999px;
  background: #f97066;
}
.time { font-variant-numeric: tabular-nums; }
.text { flex: 1 1 200px; }
.act {
  min-height: 36px;
  padding: 6px 14px;
  border: 2px solid ${BADGE.ring};
  border-radius: 8px;
  background: ${BADGE.ring};
  color: ${BADGE.fill};
  font: inherit;
  cursor: pointer;
}
.act:focus-visible {
  outline: 3px solid ${BADGE.ring};
  outline-offset: 2px;
}
.vh {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
}
@media (forced-colors: active) {
  .bar { border-color: CanvasText; background: Canvas; color: CanvasText; box-shadow: none; }
  .dot { background: CanvasText; forced-color-adjust: none; }
  .act { border-color: ButtonText; background: ButtonFace; color: ButtonText; }
  .act:focus-visible { outline-color: Highlight; }
}
`;

export interface RecordingBarOptions {
  readonly onStop: () => void;
  /** Say how much time is left when this many seconds remain. */
  readonly warnSecondsLeft: number;
  /** The product's name, for the note that says where the recording is. */
  readonly product: string;
}

export class RecordingBar {
  private host: HTMLElement | null = null;
  private time: HTMLElement | null = null;
  private label: HTMLElement | null = null;
  private live: HTMLElement | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** `performance.now()` minus the time recorded so far. */
  private origin = 0;
  private status: RecordStatus | null = null;
  /** What the bar shows: the recording in progress, or the note that it is saved. */
  private mode: 'recording' | 'saved' | null = null;
  private warned = false;
  private atTop = false;
  private readonly onFocus = () => this.place();

  constructor(
    private readonly doc: Document,
    private readonly options: RecordingBarOptions,
  ) {}

  get shown(): boolean {
    return this.host?.isConnected ?? false;
  }

  get showing(): 'recording' | 'saved' | null {
    return this.shown ? this.mode : null;
  }

  show(status: RecordStatus): void {
    if (this.showing === 'saved') this.hide();
    const first = !this.shown;
    this.status = status;
    this.origin = performance.now() - status.elapsedMs;
    if (first) this.build(status);
    this.tick();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 1000);
  }

  /** The note that the recording is saved, and that the toolbar button shows it. */
  saved(): void {
    this.hide();
    const doc = this.doc;
    const close = h(doc, 'button', { type: 'button', class: 'act' }, S.barClose);
    close.addEventListener('click', () => this.hide());
    this.mount(
      'saved',
      h(doc, 'div', { class: 'bar', role: 'region', 'aria-label': S.barSavedLabel }, h(doc, 'span', { class: 'text' }, S.barSaved(this.options.product)), close),
      S.barSaved(this.options.product),
    );
  }

  /** The recording ended: the bar goes, unless it has become the note. */
  endRecording(): void {
    if (this.mode === 'recording') this.hide();
  }

  hide(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.doc.removeEventListener('focusin', this.onFocus, true);
    this.host?.remove();
    this.host = null;
    this.status = null;
    this.mode = null;
    this.label = null;
    this.time = null;
    this.live = null;
    this.warned = false;
    this.atTop = false;
  }

  /** Bottom left, unless that would cover the element the keyboard is on. */
  private place(): void {
    const host = this.host;
    const view = this.doc.defaultView;
    if (!host || !view) return;
    // Focus in the bar itself (the page sees its host): it stays put, or a click
    // on Stop would move the button away between pressing and letting go.
    if (this.doc.activeElement === host) return;
    const focused = focusedElement(this.doc);
    let atTop = false;
    if (focused && focused !== this.doc.body && focused !== this.doc.documentElement) {
      const target = focused.getBoundingClientRect();
      const { width, height } = host.getBoundingClientRect();
      const bottomSpot = { left: EDGE, right: EDGE + width, top: view.innerHeight - EDGE - height, bottom: view.innerHeight - EDGE };
      const topSpot = { left: EDGE, right: EDGE + width, top: EDGE, bottom: EDGE + height };
      atTop = overlaps(target, bottomSpot) && !overlaps(target, topSpot);
    }
    if (atTop !== this.atTop) {
      this.atTop = atTop;
      host.style.cssText = hostStyle(atTop);
    }
  }

  private build(status: RecordStatus): void {
    const doc = this.doc;
    this.label = h(doc, 'span', {}, S.barText);
    this.time = h(doc, 'span', { class: 'time' });
    const stop = h(doc, 'button', { type: 'button', class: 'act' }, S.barStop);
    stop.addEventListener('click', () => this.options.onStop());
    this.mount(
      'recording',
      h(
        doc,
        'div',
        { class: 'bar', role: 'region', 'aria-label': S.barLabel },
        h(doc, 'span', { class: 'dot', 'aria-hidden': 'true' }),
        this.label,
        this.time,
        stop,
      ),
      S.saidBarStarted(status.shortcut),
    );
  }

  /** Puts the bar on the page, last, and says `said` once, politely. */
  private mount(mode: 'recording' | 'saved', bar: HTMLElement, said: string): void {
    const doc = this.doc;
    const host = doc.createElement(RECORDING_BAR_TAG);
    host.setAttribute(ATTR_UI, 'recording-bar');
    host.style.cssText = hostStyle(false);
    const shadow = host.attachShadow({ mode: 'open' });
    try {
      const Sheet = (doc.defaultView as Window & typeof globalThis).CSSStyleSheet;
      const sheet = new Sheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
    } catch {
      shadow.append(h(doc, 'style', {}, CSS));
    }
    const live = h(doc, 'p', { class: 'vh', 'aria-live': 'polite' });
    shadow.append(bar, live);
    (doc.body ?? doc.documentElement).append(host);
    this.host = host;
    this.live = live;
    this.mode = mode;
    doc.addEventListener('focusin', this.onFocus, true);
    // Read once, after the bar is in place.
    setTimeout(() => {
      if (this.live === live) live.textContent = said;
    }, 300);
  }

  private tick(): void {
    const status = this.status;
    if (!status || !this.time || !this.label) return;
    // Keeps the bar last on the page, even if the page adds things after it.
    // Not while it has focus: moving a focused element drops the focus.
    if (this.host?.nextSibling && this.doc.activeElement !== this.host) {
      (this.doc.body ?? this.doc.documentElement).append(this.host);
    }
    // The page may have scrolled the focused element under the bar.
    this.place();
    const elapsed = Math.min(performance.now() - this.origin, status.maxSeconds * 1000);
    const seconds = Math.floor(elapsed / 1000);
    this.time.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    this.label.textContent = status.paused ? S.barPaused : S.barText;
    const left = status.maxSeconds - seconds;
    if (!this.warned && left <= this.options.warnSecondsLeft && left > 0 && this.live) {
      this.warned = true;
      this.live.textContent = S.saidTimeLeft(left);
    }
  }
}
