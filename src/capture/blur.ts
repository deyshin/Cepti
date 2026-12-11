/**
 * Blurs what is typed into a page while the tab is recorded or pictured.
 *
 * One style sheet, adopted by the document and by every shadow root it can
 * reach, blurs text fields, drop-down lists and editable areas, whatever they
 * hold. A content script reaches closed shadow roots too, through the
 * extension API that `shadowRootOf` stands for.
 * Nothing reads the fields: the blur is drawn by the browser. Password fields
 * are left alone; they show dots already. The rules (`recording.json`) say
 * which fields; the requester checks the result in the preview before sending.
 */
import { NS } from '@/lib/ns';
import type { BlurRules } from '@/rules/help';

/** How often the sheet is put back, and new shadow roots found, while blurring. */
const RECHECK_MS = 500;

/**
 * The style sheet's text. Each selector gets two id tests that never match an
 * element, which makes it more specific than nearly any page rule.
 */
export function blurCss(rules: BlurRules): string {
  const boost = `:not(#${NS}-blur-a):not(#${NS}-blur-b)`;
  const selectors = rules.fields.map((selector) => `${selector}${boost}`).join(',\n');
  return `${selectors} {\n  filter: blur(max(${rules.minRadiusPx}px, ${rules.radius})) !important;\n}`;
}

/** An element's shadow root, if it has one. The page's own view sees open ones only. */
export type ShadowRootOf = (element: Element) => ShadowRoot | null;

export class FieldBlur {
  private readonly sheet: CSSStyleSheet;
  private readonly roots = new Set<Document | ShadowRoot>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly doc: Document,
    css: string,
    private readonly shadowRootOf: ShadowRootOf = (element) => element.shadowRoot,
  ) {
    const view = doc.defaultView;
    if (!view) throw new Error('This document has no window.');
    this.sheet = new view.CSSStyleSheet();
    this.sheet.replaceSync(css);
  }

  get active(): boolean {
    return this.timer !== null;
  }

  on(): void {
    this.apply();
    this.timer ??= setInterval(() => this.apply(), RECHECK_MS);
  }

  off(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    for (const root of this.roots) {
      root.adoptedStyleSheets = root.adoptedStyleSheets.filter((sheet) => sheet !== this.sheet);
    }
    this.roots.clear();
  }

  /** Adopts the sheet where it is missing: the page may replace a root's list at any time. */
  private apply(): void {
    this.adopt(this.doc);
    const walker = this.doc.createTreeWalker(this.doc, NodeFilter.SHOW_ELEMENT);
    const visit = (root: ShadowRoot) => {
      this.adopt(root);
      const inner = this.doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let node = inner.nextNode(); node; node = inner.nextNode()) {
        const shadow = this.shadowRootOf(node as Element);
        if (shadow) visit(shadow);
      }
    };
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const shadow = this.shadowRootOf(node as Element);
      if (shadow) visit(shadow);
    }
  }

  private adopt(root: Document | ShadowRoot): void {
    this.roots.add(root);
    if (!root.adoptedStyleSheets.includes(this.sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, this.sheet];
    }
  }
}
