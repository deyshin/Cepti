import { STRINGS as S } from '@/lib/strings';
import type { FindingView, Severity } from '@/types';

/**
 * Builds the card for one finding. Shared by the on-page panel and the
 * toolbar popup, so a finding reads the same wherever it is shown.
 *
 * Built with createElement/textContent only: page text (the excerpt) is never
 * parsed as HTML.
 */

const SEVERITY_ICON: Record<Severity, string> = { high: '▲', medium: '◆', low: '●' };

/** `createElement` with attributes and children in one call. */
export function h<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  attributes: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

/** A decorative inline SVG icon drawn from one path. */
export function svgIcon(doc: Document, path: string, size: number): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = doc.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const shape = doc.createElementNS(ns, 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', 'currentColor');
  svg.append(shape);
  return svg;
}

export interface FindingItemOptions {
  /** Offer "Show on page". Off where there is nothing to scroll to. */
  showOnPage?: boolean;
}

/**
 * One `<li>` for a finding. Buttons carry `data-action` (fix, undo, show,
 * dismiss), `data-id`, and `data-key` (`<id>:<action>`), and are described by
 * the card's heading so each one says which finding it acts on.
 */
export function createFindingItem(
  doc: Document,
  finding: FindingView,
  options: FindingItemOptions = {},
): HTMLLIElement {
  const titleId = `title-${finding.id}`;
  const action = (name: string, label: string, primary = false) =>
    h(
      doc,
      'button',
      {
        class: primary ? 'btn btn-primary' : 'btn',
        type: 'button',
        'data-action': name,
        'data-id': finding.id,
        'data-key': `${finding.id}:${name}`,
        'aria-describedby': titleId,
      },
      label,
    );

  const item = h(doc, 'li', { class: 'item', 'data-finding': finding.id });
  item.append(
    h(
      doc,
      'h3',
      { class: 'item-title', id: titleId, tabindex: '-1', 'data-key': `${finding.id}:title` },
      h(doc, 'span', { class: 'num' }, String(finding.number)),
      h(doc, 'span', {}, finding.title),
    ),
    h(
      doc,
      'p',
      { class: `severity sev-${finding.severity}` },
      h(doc, 'span', { 'aria-hidden': 'true' }, SEVERITY_ICON[finding.severity]),
      S.severity[finding.severity],
    ),
    h(doc, 'p', { class: 'explain' }, finding.plainExplanation),
  );

  if (finding.excerpt) {
    item.append(
      h(doc, 'p', { class: 'excerpt' }, h(doc, 'span', { class: 'vh' }, `${S.onThePage} `), `“${finding.excerpt}”`),
    );
  }
  if (finding.status === 'fixed') {
    item.append(h(doc, 'p', { class: 'state' }, h(doc, 'span', { 'aria-hidden': 'true' }, '✓'), S.fixed));
  } else if (!finding.fix) {
    item.append(h(doc, 'p', { class: 'note' }, S.noFix));
  }

  const actions = h(doc, 'div', { class: 'actions' });
  if (finding.status === 'fixed') {
    actions.append(action('undo', S.undo));
  } else if (finding.fix) {
    actions.append(action('fix', finding.fix.label, true));
  }
  // The lookalike warning is about the address, not an element on the page.
  if (options.showOnPage !== false && finding.detectorId !== 'lookalike') {
    actions.append(action('show', S.showOnPage));
  }
  if (finding.status === 'open') actions.append(action('dismiss', S.hide));
  if (actions.childElementCount > 0) item.append(actions);
  return item;
}

/** A string that changes whenever the rendered list would. Lets callers skip needless re-renders. */
export function findingsSignature(findings: FindingView[]): string {
  return JSON.stringify(
    findings.map((f) => [f.id, f.number, f.status, f.title, f.severity, f.plainExplanation, f.excerpt, f.fix?.label ?? '']),
  );
}
