import { composite, contrastRatio, effectiveBackground, parseColor, textContrast } from '@/lib/color';
import { buttonLabel, isRendered, styleOf } from '@/lib/dom';
import { selectorFor } from '@/lib/selector';
import { normalizeText } from '@/lib/text';
import { explain, type ConsentRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 6: asymmetric consent choice.
 *
 * Looks at consent dialogs and cookie banners that offer a "yes". It flags
 * the dialog when "no" is:
 *  - only a plain link while "yes" is a button;
 *  - less than half the size of "yes";
 *  - much fainter than "yes"; or
 *  - not offered on this first screen at all.
 *
 * The fix restyles "no" to match "yes". A missing "no" has no fix: there is
 * nothing to restyle, so it is a warning only.
 *
 * Only dialogs that talk about cookies, consent or tracking are judged. A
 * "Save changes?" box with a bold Save button is ordinary design, not a trap.
 */
export function createConsentDetector(rules: ConsentRules, env: DetectorEnv): Detector {
  return {
    id: 'consent',
    detect(root) {
      const findings: Finding[] = [];
      for (const dialog of findConsentDialogs(root, rules, env)) {
        const { accept, reject } = readChoices(dialog, rules, env);
        if (!accept) continue;

        if (!reject) {
          findings.push(
            makeFinding(env, rules, dialog, { explanation: explain(rules, 'missing'), variant: 'missing' }),
          );
          continue;
        }

        const problem = compareChoices(accept, reject, rules);
        if (!problem) continue;
        findings.push(
          makeFinding(env, rules, reject, {
            explanation: explain(rules, problem),
            fix: { kind: 'equalize-choice', label: rules.fix.label, referenceSelector: selectorFor(accept) },
          }),
        );
      }
      return findings;
    },
  };
}

/** Visible dialogs and banners that are about consent. Outermost only. */
function findConsentDialogs(root: Document, rules: ConsentRules, env: DetectorEnv): Element[] {
  const known = [...rules.knownBannerSelectors, ...env.site.consent.dialogSelectors];
  const candidates = new Set<Element>();
  for (const selector of [rules.dialogSelector, ...known]) {
    try {
      for (const el of Array.from(root.querySelectorAll(selector))) candidates.add(el);
    } catch {
      // A bad per-site selector must not stop the others.
    }
  }

  const visible = [...candidates].filter((el) => !isSkipped(env, el) && isRendered(el));
  const outermost = visible.filter((el) => !visible.some((other) => other !== el && other.contains(el)));

  return outermost.filter((el) => {
    const text = normalizeText(el.textContent ?? '');
    if (text.length > rules.maxDialogTextLength) return false;
    if (known.some((selector) => safeMatches(el, selector))) return true;
    return rules.consentContext.some((pattern) => pattern.test(text));
  });
}

interface Choices {
  accept: Element | null;
  reject: Element | null;
}

function readChoices(dialog: Element, rules: ConsentRules, env: DetectorEnv): Choices {
  const controls = Array.from(dialog.querySelectorAll(rules.choiceSelector)).filter(
    (el) => !isSkipped(env, el) && isRendered(el) && area(el) > 0,
  );
  const labelled = controls
    .map((el) => ({ el, label: cleanLabel(buttonLabel(el)) }))
    .filter(({ label }) => label !== '' && label.length <= rules.maxChoiceLength);

  const pick = (siteSelectors: string[], patterns: RegExp[]): Element | null => {
    for (const selector of siteSelectors) {
      const el = controls.find((control) => safeMatches(control, selector));
      if (el) return el;
    }
    const matches = labelled.filter(({ label }) => patterns.some((pattern) => pattern.test(label)));
    // If there are several, judge the most prominent one.
    matches.sort((a, b) => area(b.el) - area(a.el));
    return matches[0]?.el ?? null;
  };

  return {
    accept: pick(env.site.consent.acceptSelectors, rules.acceptPatterns),
    reject: pick(env.site.consent.rejectSelectors, rules.rejectPatterns),
  };
}

/** How "no" falls short of "yes", or null when they are on equal footing. */
export function compareChoices(
  accept: Element,
  reject: Element,
  rules: ConsentRules,
): 'link' | 'small' | 'faint' | null {
  if (looksLikeButton(accept) && !looksLikeButton(reject)) return 'link';
  if (area(reject) < rules.minAreaRatio * area(accept)) return 'small';

  const yes = textContrast(accept);
  const no = textContrast(reject);
  if (yes && no && no.ratio < rules.minRejectContrast && no.ratio < rules.contrastRatioFactor * yes.ratio) {
    return 'faint';
  }
  return null;
}

/** True when the control has a visible fill or outline, like a button. A bare text link has neither. */
export function looksLikeButton(el: Element): boolean {
  const style = styleOf(el);
  if (style.backgroundImage && style.backgroundImage !== 'none') return true;

  const fill = parseColor(style.backgroundColor, el.ownerDocument);
  if (fill && fill.a >= 0.2) {
    const behind = el.parentElement ? effectiveBackground(el.parentElement) : null;
    if (!behind || contrastRatio(composite(fill, behind), behind) >= 1.15) return true;
  }

  let outlinedSides = 0;
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const width = Number.parseFloat(style.getPropertyValue(`border-${side}-width`));
    const lineStyle = style.getPropertyValue(`border-${side}-style`);
    const color = parseColor(style.getPropertyValue(`border-${side}-color`), el.ownerDocument);
    if (width >= 1 && lineStyle !== 'none' && lineStyle !== 'hidden' && color && color.a >= 0.2) outlinedSides++;
  }
  return outlinedSides >= 3;
}

export function area(el: Element): number {
  const rect = el.getBoundingClientRect();
  return rect.width * rect.height;
}

/** Strips icons, arrows and punctuation around a caption: "✓ Accept all »" → "Accept all". */
export function cleanLabel(label: string): string {
  return label.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}
