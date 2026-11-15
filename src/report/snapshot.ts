import { buttonLabel, isOurs, isPasswordField, styleOf } from '@/lib/dom';
import type { ReportRules } from '@/rules';
import { words } from './redact';

/**
 * A plain-data copy of one part of a page: tags, a few safe attributes, a few
 * computed styles, sizes, and words (masked unless the user chose otherwise).
 *
 * What is never copied, in either mode:
 *  - anything typed: the value of a field, the content of a textarea or of an
 *    editable region, the chosen option of a select;
 *  - password fields, at all;
 *  - link targets, image addresses, scripts, styles, frames.
 */
export interface SnapNode {
  tag: string;
  attrs?: Record<string, string>;
  /** Words directly inside this element. */
  text?: string;
  style?: Record<string, string>;
  /** left, top, width, height in CSS pixels, relative to the viewport. */
  box?: [number, number, number, number];
  children?: SnapNode[];
  /** Why the inside was left out. */
  omitted?: string;
}

const NO_CONTENT = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'canvas', 'video', 'audio']);
const TYPED = new Set(['textarea', 'select']);
const BUTTON_INPUTS = new Set(['button', 'submit', 'reset']);

export function snapshotElement(root: Element, unmask: boolean, rules: ReportRules): SnapNode {
  let budget = rules.maxNodes;

  const visit = (el: Element, depth: number): SnapNode | null => {
    if (isOurs(el) || isPasswordField(el)) return null;
    budget -= 1;
    const tag = el.localName;
    const node: SnapNode = { tag };

    const attrs: Record<string, string> = {};
    for (const name of rules.keptAttributes) {
      const value = el.getAttribute(name);
      if (value !== null) attrs[name] = value.slice(0, 200);
    }
    for (const name of rules.textAttributes) {
      const value = el.getAttribute(name);
      if (value) attrs[name] = words(value, unmask, rules);
    }
    if (el.hasAttribute('href')) attrs.href = '(link)';
    if (tag === 'input') {
      const type = (el.getAttribute('type') ?? 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') attrs.checked = String((el as HTMLInputElement).checked);
      // Only the author's caption of a button-type input. Never what was typed.
      if (BUTTON_INPUTS.has(type)) node.text = words(buttonLabel(el), unmask, rules);
    }
    if (Object.keys(attrs).length > 0) node.attrs = attrs;

    const computed = styleOf(el);
    const style: Record<string, string> = {};
    for (const property of rules.styleProperties) {
      const value = computed.getPropertyValue(property);
      if (value) style[property] = value;
    }
    node.style = style;
    const rect = el.getBoundingClientRect();
    node.box = [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)];

    if (NO_CONTENT.has(tag) || tag === 'svg') {
      node.omitted = 'not copied';
      return node;
    }
    if (TYPED.has(tag) || (el as HTMLElement).isContentEditable) {
      node.omitted = 'typed text is never copied';
      return node;
    }

    const own = Array.from(el.childNodes)
      .filter((child) => child.nodeType === 3)
      .map((child) => child.nodeValue ?? '')
      .join(' ');
    if (own.trim() !== '' && node.text === undefined) node.text = words(own, unmask, rules);

    if (depth >= rules.maxDepth) {
      if (el.childElementCount > 0) node.omitted = 'too deep';
      return node;
    }
    const children: SnapNode[] = [];
    for (const child of Array.from(el.children)) {
      if (budget <= 0) {
        node.omitted = 'too many parts';
        break;
      }
      const copy = visit(child, depth + 1);
      if (copy) children.push(copy);
    }
    if (children.length > 0) node.children = children;
    return node;
  };

  return visit(root, 0) ?? { tag: root.localName, omitted: 'not copied' };
}
