import { labelsFor, styleOf, viewOf } from '@/lib/dom';
import { ATTR_FIXED, ATTR_UI } from '@/lib/ns';
import type { FixAction, FixKind } from '@/types';

/**
 * Applies the one-click fixes.
 *
 * Every fix is reversible: `applyFix` returns a function that puts the page
 * back exactly as it was. Fixes only restyle, relabel, or untick. They never
 * remove page content and never submit anything.
 */

export type Undo = () => void;

/**
 * Fix kinds that leave the detected pattern in place on purpose (the claim is
 * still on the page, just dimmed and labeled). For every other kind, a
 * detector reporting the element again means the page undid the fix.
 */
export const FIX_LEAVES_PATTERN: Record<FixKind, boolean> = {
  uncheck: false,
  'rewrite-label': false,
  'hide-with-note': false,
  'dim-with-label': true,
  'make-readable': false,
  'equalize-choice': false,
};

/** Applies a fix to `el`. Returns its undo, or null if there was nothing to do. */
export function applyFix(el: Element, fix: FixAction): Undo | null {
  switch (fix.kind) {
    case 'uncheck':
      return uncheck(el);
    case 'rewrite-label':
      return rewriteLabel(el, fix.text);
    case 'hide-with-note':
      return hideWithNote(el, fix.note);
    case 'dim-with-label':
      return dimWithLabel(el, fix.note);
    case 'make-readable':
      return makeReadable(el, fix);
    case 'equalize-choice':
      return equalizeChoice(el, fix.referenceSelector);
  }
}

// --- uncheck ---------------------------------------------------------------

function uncheck(el: Element): Undo | null {
  if (!isOn(el)) return null;
  setOn(el, false);
  if (isOn(el)) return null; // the page forced it back on

  const highlightTarget = (labelsFor(el)[0] ?? el) as HTMLElement;
  const undoHighlight = setStyles(highlightTarget, HIGHLIGHT);
  const undoMark = mark(el, 'uncheck');
  return () => {
    undoHighlight();
    undoMark();
    setOn(el, true);
  };
}

function isOn(el: Element): boolean {
  if (el.localName === 'input') return (el as HTMLInputElement).checked === true;
  return el.getAttribute('aria-checked') === 'true';
}

/** Toggles the way a person would (a click), so the page's own code notices. */
function setOn(el: Element, on: boolean): void {
  if (isOn(el) === on) return;
  (el as HTMLElement).click();
  if (isOn(el) === on) return;

  // The click did not take (custom widget). Set the state directly.
  if (el.localName === 'input') {
    (el as HTMLInputElement).checked = on;
    const EventCtor = (viewOf(el) as Window & typeof globalThis).Event;
    el.dispatchEvent(new EventCtor('input', { bubbles: true }));
    el.dispatchEvent(new EventCtor('change', { bubbles: true }));
  } else {
    el.setAttribute('aria-checked', String(on));
  }
}

// --- rewrite-label ---------------------------------------------------------

function rewriteLabel(el: Element, text: string): Undo | null {
  const undos: Undo[] = [];

  if (el.localName === 'input') {
    // Button-type input: the caption is the `value` attribute.
    undos.push(setAttribute(el, 'value', text));
  } else {
    const nodes = textNodesIn(el).filter((node) => (node.nodeValue ?? '').trim() !== '');
    if (nodes.length === 0 && !el.hasAttribute('aria-label')) return null;
    const originals = nodes.map((node) => node.nodeValue);
    nodes.forEach((node, index) => {
      node.nodeValue = index === 0 ? text : '';
    });
    undos.push(() => {
      nodes.forEach((node, index) => {
        node.nodeValue = originals[index] ?? '';
      });
    });
  }

  for (const attr of ['aria-label', 'title']) {
    if (el.hasAttribute(attr)) undos.push(setAttribute(el, attr, text));
  }
  undos.push(mark(el, 'rewrite-label'));
  return () => runAll(undos);
}

// --- hide-with-note --------------------------------------------------------

function hideWithNote(el: Element, note: string): Undo | null {
  const undoStyle = setStyles(el as HTMLElement, { display: 'none' });
  const noteEl = makeNote(el.ownerDocument, note);
  el.insertAdjacentElement('afterend', noteEl);
  const undoMark = mark(el, 'hide-with-note');
  return () => {
    noteEl.remove();
    undoMark();
    undoStyle();
  };
}

// --- dim-with-label --------------------------------------------------------

function dimWithLabel(el: Element, note: string): Undo | null {
  const undoStyle = setStyles(el as HTMLElement, { opacity: '0.55' });
  const noteEl = makeNote(el.ownerDocument, note);
  el.insertAdjacentElement('afterend', noteEl);
  const undoMark = mark(el, 'dim-with-label');
  return () => {
    noteEl.remove();
    undoMark();
    undoStyle();
  };
}

// --- make-readable ---------------------------------------------------------

function makeReadable(
  el: Element,
  fix: Extract<FixAction, { kind: 'make-readable' }>,
): Undo | null {
  const undoStyle = setStyles(el as HTMLElement, {
    'font-size': `${fix.fontSizePx}px`,
    'line-height': '1.5',
    color: fix.color,
    'background-color': fix.background,
    opacity: '1',
    'text-shadow': 'none',
    filter: 'none',
  });
  const undoMark = mark(el, 'make-readable');
  return () => {
    undoMark();
    undoStyle();
  };
}

// --- equalize-choice -------------------------------------------------------

const COPIED_PROPERTIES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration-line',
  'color',
  'background-color',
  'background-image',
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'border-top-left-radius',
  'border-top-right-radius',
  'border-bottom-right-radius',
  'border-bottom-left-radius',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'box-shadow',
  'opacity',
  'cursor',
];

/** Makes the "no" choice look like the "yes" choice it sits next to. */
function equalizeChoice(el: Element, referenceSelector: string): Undo | null {
  let reference: Element | null = null;
  try {
    reference = el.ownerDocument.querySelector(referenceSelector);
  } catch {
    reference = null;
  }
  if (!reference || reference === el) return null;

  const referenceStyle = styleOf(reference);
  const referenceRect = reference.getBoundingClientRect();
  const styles: Record<string, string> = {};
  for (const property of COPIED_PROPERTIES) {
    styles[property] = referenceStyle.getPropertyValue(property);
  }
  const display = referenceStyle.display;
  styles.display = display === 'inline' || display === 'none' ? 'inline-block' : display;
  styles['box-sizing'] = 'border-box';
  styles['min-width'] = `${Math.round(referenceRect.width)}px`;
  styles['min-height'] = `${Math.round(referenceRect.height)}px`;
  styles['text-align'] = 'center';
  styles['align-items'] = 'center';
  styles['justify-content'] = 'center';
  styles.visibility = 'visible';

  const undoStyle = setStyles(el as HTMLElement, styles);
  const undoMark = mark(el, 'equalize-choice');
  return () => {
    undoMark();
    undoStyle();
  };
}

// --- helpers ---------------------------------------------------------------

/** A dashed dark ring on a white halo: visible on any page background. */
const HIGHLIGHT = {
  outline: '2px dashed #111111',
  'outline-offset': '2px',
  'box-shadow': '0 0 0 4px #ffffff',
  'border-radius': '4px',
};

function runAll(undos: Undo[]): void {
  for (const undo of [...undos].reverse()) undo();
}

/** Sets inline styles with `!important` and returns an undo that restores the attribute. */
function setStyles(el: HTMLElement, styles: Record<string, string>): Undo {
  const previous = el.getAttribute('style');
  for (const [property, value] of Object.entries(styles)) {
    el.style.setProperty(property, value, 'important');
  }
  return () => {
    // Read the attribute first. Browsers update it lazily after `el.style`
    // changes, and removing it before that has happened can leave an empty
    // style="" behind. Undo must leave no trace.
    void el.getAttribute('style');
    if (previous === null) el.removeAttribute('style');
    else el.setAttribute('style', previous);
  };
}

function setAttribute(el: Element, name: string, value: string): Undo {
  const previous = el.getAttribute(name);
  el.setAttribute(name, value);
  return () => {
    if (previous === null) el.removeAttribute(name);
    else el.setAttribute(name, previous);
  };
}

function mark(el: Element, kind: FixKind): Undo {
  return setAttribute(el, ATTR_FIXED, kind);
}

function textNodesIn(el: Element): Text[] {
  const walker = el.ownerDocument.createTreeWalker(el, 0x4 /* SHOW_TEXT */);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/** A small label left in the page next to a fixed element. Detectors skip it. */
function makeNote(doc: Document, text: string): HTMLElement {
  const note = doc.createElement('span');
  note.setAttribute(ATTR_UI, 'note');
  note.textContent = text;
  note.style.cssText = [
    'all: initial',
    'display: inline-block',
    'margin: 2px 4px',
    'padding: 2px 8px',
    'border: 1px solid #111111',
    'border-radius: 4px',
    'background: #ffffff',
    'color: #111111',
    'font: 13px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif',
    'vertical-align: middle',
  ].join('; ');
  return note;
}
