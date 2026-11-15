import { textContrast } from '@/lib/color';
import { buttonLabel, isEditableContext, isRendered, labelsFor, styleOf } from '@/lib/dom';
import { selectorFor } from '@/lib/selector';
import { normalizeText } from '@/lib/text';
import { explain, type ChoiceRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { area, cleanLabel, looksLikeButton } from './consent';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 8: lopsided choice.
 *
 * The same trick as a lopsided consent prompt, anywhere else on a page:
 *  - a "no" ("No thanks", "Maybe later", "Cancel membership", "Continue in
 *    browser") in pale or tiny text next to a prominent button; and
 *  - one option in a set of radio buttons in pale or tiny text while another
 *    stands out (a refund to store credit as a bright card, a refund to your
 *    own card as a grey footnote).
 *
 * The fix restyles the weak choice to match the strong one.
 *
 * A filled button next to an outlined one, or next to a readable link, is
 * ordinary design and is left alone: a choice is only flagged when it is hard
 * to read (below the contrast rule) or tiny. Consent dialogs belong to the
 * consent detector and are skipped here.
 */
export function createChoiceDetector(rules: ChoiceRules, env: DetectorEnv): Detector {
  return {
    id: 'choice',
    detect(root) {
      return [...declines(root, rules, env), ...options(root, rules, env)];
    },
  };
}

type Weakness = 'faint' | 'small';

/** The text a person reads first in an element: the largest piece of it. */
function mainText(el: Element): { size: number; ratio: number | null } {
  let best: Element | null = null;
  let bestSize = 0;
  for (const node of [el, ...Array.from(el.querySelectorAll('*'))]) {
    const hasOwnText = Array.from(node.childNodes).some((child) => child.nodeType === 3 && (child.nodeValue ?? '').trim() !== '');
    if (!hasOwnText || !isRendered(node)) continue;
    const size = Number.parseFloat(styleOf(node).fontSize) || 0;
    if (size > bestSize) {
      best = node;
      bestSize = size;
    }
  }
  const target = best ?? el;
  return {
    size: bestSize || Number.parseFloat(styleOf(el).fontSize) || 0,
    ratio: textContrast(target)?.ratio ?? null,
  };
}

function weakness(
  weak: { size: number; ratio: number | null },
  strong: { size: number; ratio: number | null },
  rules: ChoiceRules,
): Weakness | null {
  if (
    weak.ratio !== null &&
    strong.ratio !== null &&
    weak.ratio < rules.minContrast &&
    weak.ratio < rules.contrastRatioFactor * strong.ratio
  ) {
    return 'faint';
  }
  if (weak.size > 0 && weak.size <= rules.smallFontPx && weak.size <= rules.fontRatio * strong.size) return 'small';
  return null;
}

function isDisabled(el: Element): boolean {
  return el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true';
}

// --- a pale "no" next to a prominent "yes" ----------------------------------

function declines(root: Document, rules: ChoiceRules, env: DetectorEnv): Finding[] {
  const findings: Finding[] = [];
  const isDecline = (el: Element) => {
    const label = cleanLabel(buttonLabel(el));
    return label !== '' && label.length <= rules.maxChoiceLength && rules.declinePatterns.some((p) => p.test(label));
  };

  for (const el of Array.from(root.querySelectorAll(rules.choiceSelector))) {
    // Cheap checks first: most links on a page are not a "no".
    if ((el.textContent ?? '').length > rules.maxChoiceLength * 2) continue;
    if (isSkipped(env, el) || isEditableContext(el) || isDisabled(el)) continue;
    if (!isDecline(el) || !isRendered(el)) continue;

    const rival = findRival(el, isDecline, rules, env);
    if (!rival || inConsentContext(el, rival, rules)) continue;
    const problem = weakness(mainText(el), mainText(rival), rules);
    if (!problem) continue;

    findings.push(
      makeFinding(env, rules, el, {
        explanation: explain(rules, problem === 'small' ? 'small' : 'default'),
        fix: { kind: 'equalize-choice', label: rules.fix.label, referenceSelector: selectorFor(rival) },
      }),
    );
  }
  return findings;
}

/** The prominent, readable button a "no" sits next to, if there is one close by. */
function findRival(
  el: Element,
  isDecline: (el: Element) => boolean,
  rules: ChoiceRules,
  env: DetectorEnv,
): Element | null {
  let node = el.parentElement;
  for (let depth = 0; node && depth < rules.maxAncestorDepth; depth++, node = node.parentElement) {
    if (node === el.ownerDocument.body || node === el.ownerDocument.documentElement) break;
    if ((node.textContent ?? '').length > rules.maxGroupTextLength) break;

    const others = Array.from(node.querySelectorAll(rules.choiceSelector)).filter(
      (other) =>
        other !== el &&
        !other.contains(el) &&
        !el.contains(other) &&
        !isSkipped(env, other) &&
        !isDisabled(other) &&
        isRendered(other),
    );
    if (others.length > rules.maxGroupControls) break;

    const strong = others
      .filter((other) => looksLikeButton(other) && !isDecline(other))
      .filter((other) => (mainText(other).ratio ?? 0) >= rules.minContrast)
      .sort((a, b) => area(b) - area(a));
    if (strong[0]) return strong[0];
  }
  return null;
}

/** Consent dialogs are the consent detector's job. */
function inConsentContext(el: Element, rival: Element, rules: ChoiceRules): boolean {
  let container: Element | null = el.closest(rules.dialogSelector);
  if (!container) {
    container = el.parentElement;
    while (container && !container.contains(rival)) container = container.parentElement;
    container = container?.parentElement ?? container;
  }
  if (!container) return false;
  const text = normalizeText(container.textContent ?? '');
  return text.length <= rules.maxGroupTextLength * 10 && rules.skipContext.some((pattern) => pattern.test(text));
}

// --- one option made weak in a set of radio buttons -------------------------

function options(root: Document, rules: ChoiceRules, env: DetectorEnv): Finding[] {
  const groups = new Map<Element | Document, Map<string, Element[]>>();
  for (const input of Array.from(root.querySelectorAll('input[type="radio"]'))) {
    const name = input.getAttribute('name');
    if (!name || isDisabled(input) || isSkipped(env, input)) continue;
    const scope = input.closest('form') ?? root;
    const byName = groups.get(scope) ?? new Map<string, Element[]>();
    groups.set(scope, byName);
    byName.set(name, [...(byName.get(name) ?? []), input]);
  }

  const findings: Finding[] = [];
  for (const byName of groups.values()) {
    for (const inputs of byName.values()) {
      const rows = inputs
        .map((input) => labelsFor(input)[0])
        .filter((label): label is Element => label !== undefined && isRendered(label))
        .map((label) => ({ label, look: mainText(label) }));
      if (rows.length < 2 || rows.length !== inputs.length || rows.length > rules.maxOptions) continue;

      const strongest = rows.reduce((a, b) =>
        b.look.size > a.look.size || (b.look.size === a.look.size && (b.look.ratio ?? 0) > (a.look.ratio ?? 0)) ? b : a,
      );
      const best = {
        size: Math.max(...rows.map((row) => row.look.size)),
        ratio: Math.max(...rows.map((row) => row.look.ratio ?? 0)),
      };
      const weak = rows.filter((row) => row !== strongest && weakness(row.look, best, rules) !== null);
      if (weak.length === 0) continue;

      for (const row of weak) {
        findings.push(
          makeFinding(env, rules, row.label, {
            explanation: explain(rules, 'option'),
            variant: 'option',
            fix: {
              kind: 'equalize-choice',
              label: rules.fix.label,
              referenceSelector: selectorFor(strongest.label),
            },
          }),
        );
      }
    }
  }
  return findings;
}
