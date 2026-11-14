import { ATTR_UI, OVERLAY_TAG } from './ns';
import { normalizeText } from './text';

/**
 * DOM helpers shared by detectors, fixes and the overlay.
 *
 * Privacy rules enforced here:
 *  - Text comes from text nodes and author-written attributes only. Nothing in
 *    this file (or anywhere else) reads the `.value` of a field the user can
 *    type into.
 *  - Editable regions, text fields and password fields are skipped entirely.
 *
 * Realm rule: never use `instanceof` on elements. Detectors also run on iframe
 * documents (in tests), where constructors differ. Use `localName`/`matches()`.
 */

/** The window that owns a node. */
export function viewOf(node: Node): Window {
  const doc = node.nodeType === 9 ? (node as Document) : node.ownerDocument;
  const view = doc?.defaultView;
  if (!view) throw new Error('Node is not in a document with a window');
  return view;
}

export function styleOf(el: Element): CSSStyleDeclaration {
  return viewOf(el).getComputedStyle(el);
}

/** True for nodes this add-on put on the page (overlay, notes left by fixes). */
export function isOurs(el: Element): boolean {
  return el.localName === OVERLAY_TAG || el.closest(`[${ATTR_UI}], ${OVERLAY_TAG}`) !== null;
}

/** True when `el` is, or sits inside, something the user types into. */
export function isEditableContext(el: Element): boolean {
  if ((el as HTMLElement).isContentEditable) return true;
  return el.closest('textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

export function isPasswordField(el: Element): boolean {
  return el.localName === 'input' && (el.getAttribute('type') ?? '').toLowerCase() === 'password';
}

/** True when the element takes up space and is not hidden by CSS. */
export function isRendered(el: Element): boolean {
  const withCheck = el as Element & { checkVisibility?: (options?: object) => boolean };
  if (typeof withCheck.checkVisibility === 'function') {
    return withCheck.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
      contentVisibilityAuto: true,
    });
  }
  if (el.getClientRects().length === 0) return false;
  const style = styleOf(el);
  return (
    style.visibility !== 'hidden' &&
    style.visibility !== 'collapse' &&
    Number.parseFloat(style.opacity || '1') > 0
  );
}

/**
 * An element's text the way a person reads it.
 *
 * `textContent` glues neighboring blocks together ("Newsletter" + "Weekly"
 * becomes "NewsletterWeekly"), which hides whole words from the rules.
 * `innerText` keeps the line breaks between blocks, and leaves out text that
 * is not displayed. It needs layout, so use this on a few chosen elements,
 * not on every node of a page.
 */
export function readableText(el: Element): string {
  const inner = (el as HTMLElement).innerText;
  return normalizeText(typeof inner === 'string' && inner.trim() !== '' ? inner : (el.textContent ?? ''));
}

const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset']);

/**
 * The caption of a clickable control, as the page author wrote it.
 *
 * For `<input>` this only looks at button-type inputs and only at the `value`
 * *attribute* (the author's caption). It never reads what a user typed.
 */
export function buttonLabel(el: Element): string {
  if (el.localName === 'input') {
    const type = (el.getAttribute('type') ?? '').toLowerCase();
    if (!BUTTON_INPUT_TYPES.has(type)) return '';
    return normalizeText(el.getAttribute('value') ?? el.getAttribute('aria-label') ?? '');
  }
  const text = readableText(el);
  if (text) return text;
  return normalizeText(el.getAttribute('aria-label') ?? el.getAttribute('title') ?? '');
}

/** True if a clickable wraps a field the user can type into. Such wrappers are skipped. */
export function containsTypingField(el: Element): boolean {
  return (
    el.querySelector(
      'textarea, select, [contenteditable]:not([contenteditable="false"]), input:not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="checkbox"]):not([type="radio"])',
    ) !== null
  );
}

/** Label elements tied to a form control (via `for`, wrapping, or aria-labelledby). */
export function labelsFor(control: Element): Element[] {
  const doc = control.ownerDocument;
  const found: Element[] = [];
  const add = (el: Element | null | undefined) => {
    if (el && !found.includes(el)) found.push(el);
  };

  const labelledBy = control.getAttribute('aria-labelledby');
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      if (id) add(doc.getElementById(id));
    }
  }
  const native = (control as HTMLInputElement).labels;
  if (native) {
    for (const label of Array.from(native)) add(label);
  }
  add(control.closest('label'));
  return found;
}

/**
 * The words that describe a checkbox or toggle: aria-label, its labels, or,
 * failing those, the short row of text it sits in.
 */
export function labelTextFor(control: Element, maxLength: number): string {
  const parts: string[] = [];
  const ariaLabel = control.getAttribute('aria-label');
  if (ariaLabel) parts.push(ariaLabel);
  for (const label of labelsFor(control)) parts.push(readableText(label));

  const direct = normalizeText(parts.join(' '));
  if (direct) return direct;

  // Custom toggles often have no real label, just a caption in the same row.
  let node = control.parentElement;
  for (let depth = 0; node && depth < 2; depth++, node = node.parentElement) {
    // A cheap length check first; the row may be a whole page section.
    if ((node.textContent ?? '').length > maxLength * 2) break;
    const candidate = readableText(node);
    if (candidate.length > maxLength) break;
    if (candidate.length >= 3) return candidate;
  }
  return '';
}

/**
 * Where to pin a badge for `el`. Falls back to the control's label when the
 * control itself is visually hidden (custom-styled checkboxes do this).
 */
export function anchorRect(el: Element): DOMRect | null {
  const rect = el.getBoundingClientRect();
  if (rect.width >= 4 && rect.height >= 4 && isRendered(el)) return rect;
  for (const label of labelsFor(el)) {
    const labelRect = label.getBoundingClientRect();
    if (labelRect.width > 0 && labelRect.height > 0 && isRendered(label)) return labelRect;
  }
  return null;
}

/** True when the control, or failing that its label, can be seen. */
export function isControlPresented(control: Element): boolean {
  return anchorRect(control) !== null;
}

const SKIPPED_TEXT_CONTAINERS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'textarea',
  'select',
  'option',
  'iframe',
  'object',
  'canvas',
  'head',
  'title',
  'code',
  'pre',
  'kbd',
  'samp',
]);

// NodeFilter constants, spelled out so this works in any realm.
const SHOW_ELEMENT = 0x1;
const SHOW_TEXT = 0x4;
const FILTER_ACCEPT = 1;
const FILTER_REJECT = 2;
const FILTER_SKIP = 3;

/**
 * Collects text nodes whose text passes `test`, skipping scripts, code
 * samples, anything the user can type into, and this add-on's own UI.
 */
export function collectTextNodes(
  doc: Document,
  test: (text: string) => boolean,
  limit = 2000,
): Text[] {
  const start = doc.body ?? doc.documentElement;
  if (!start) return [];
  const walker = doc.createTreeWalker(start, SHOW_ELEMENT | SHOW_TEXT, {
    acceptNode(node: Node): number {
      if (node.nodeType === 1) {
        const el = node as HTMLElement;
        if (SKIPPED_TEXT_CONTAINERS.has(el.localName)) return FILTER_REJECT;
        if (el.localName === OVERLAY_TAG || el.hasAttribute(ATTR_UI)) return FILTER_REJECT;
        if (el.isContentEditable) return FILTER_REJECT;
        return FILTER_SKIP;
      }
      const text = node.nodeValue ?? '';
      return text.trim() !== '' && test(text) ? FILTER_ACCEPT : FILTER_SKIP;
    },
  });

  const out: Text[] = [];
  while (out.length < limit && walker.nextNode()) {
    out.push(walker.currentNode as Text);
  }
  return out;
}

export interface TextSearch<T> {
  /** Cheap test a text node must pass to be looked at. */
  prefilter: (text: string) => boolean;
  /** Elements with more text than this are not considered. */
  maxTextLength: number;
  /** How far up from a text node to look. */
  maxAncestorDepth: number;
  /** Returns what was recognized in the (normalized) text, or null. */
  match: (text: string) => T | null;
}

/**
 * Finds the innermost elements whose text satisfies `match`.
 *
 * Markup often splits one phrase across elements (`Only <b>2</b> left`), so a
 * match is looked for a few levels up from each text node. An ancestor only
 * counts if none of its children holds the whole match on its own: otherwise
 * a price elsewhere in a product card would get the whole card flagged for a
 * claim that belongs to one small badge inside it.
 */
export function findInnermostByText<T>(doc: Document, search: TextSearch<T>): Map<Element, T> {
  const found = new Map<Element, T>();
  const passedOver = new Set<Element>();
  const textOf = (el: Element) => normalizeText(el.textContent ?? '');

  for (const node of collectTextNodes(doc, search.prefilter, 4000)) {
    let el = node.parentElement;
    for (let depth = 0; el && depth <= search.maxAncestorDepth; depth++, el = el.parentElement) {
      if (found.has(el) || passedOver.has(el)) break;
      const text = textOf(el);
      if (text.length > search.maxTextLength) break;
      const result = search.match(text);
      if (result === null) continue;
      const childHoldsIt = Array.from(el.children).some((child) => search.match(textOf(child)) !== null);
      if (childHoldsIt) passedOver.add(el);
      else found.set(el, result);
      break;
    }
  }
  return found;
}

/** Drops elements that contain another element from the same list. */
export function innermost<T extends Element>(elements: T[]): T[] {
  return elements.filter((el) => !elements.some((other) => other !== el && el.contains(other)));
}
