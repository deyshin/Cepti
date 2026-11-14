/**
 * Builds a CSS selector that resolves to exactly `el` in its document.
 *
 * Prefers a short `#id` when the id looks hand-written and is unique. Ids that
 * look generated (long digit runs, colons, hashes) are skipped, because they
 * change between page loads and the countdown detector keys its memory on
 * URL + selector.
 */
export function selectorFor(el: Element): string {
  const doc = el.ownerDocument;
  const root = doc.documentElement;
  if (el === root) return 'html';

  const direct = stableIdSelector(el);
  if (direct) return direct;

  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node !== root) {
    const anchored = node === el ? null : stableIdSelector(node);
    if (anchored) {
      parts.unshift(anchored);
      return parts.join(' > ');
    }
    const tag = node.localName;
    let index = 1;
    for (let sib = node.previousElementSibling; sib; sib = sib.previousElementSibling) {
      if (sib.localName === tag) index++;
    }
    parts.unshift(`${escapeIdent(tag)}:nth-of-type(${index})`);
    node = node.parentElement;
  }
  parts.unshift('html');
  return parts.join(' > ');
}

/** Resolves a selector made by `selectorFor`. Returns null if it no longer matches. */
export function resolveSelector(doc: Document, selector: string): Element | null {
  try {
    return doc.querySelector(selector);
  } catch {
    return null;
  }
}

function stableIdSelector(el: Element): string | null {
  const id = el.id;
  if (!id || !looksStable(id)) return null;
  const selector = `#${escapeIdent(id)}`;
  try {
    return el.ownerDocument.querySelectorAll(selector).length === 1 ? selector : null;
  } catch {
    return null;
  }
}

function looksStable(id: string): boolean {
  if (id.length > 48) return false;
  if (!/^[A-Za-z][\w-]*$/.test(id)) return false;
  if (/\d{4,}/.test(id)) return false;
  if (/[0-9a-f]{8,}/i.test(id) && /\d/.test(id)) return false;
  return true;
}

function escapeIdent(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/[^\w-]/g, (ch) => `\\${ch}`);
}
