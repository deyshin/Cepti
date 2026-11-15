import { textContrast } from '@/lib/color';
import { findInnermostByText, isRendered, styleOf } from '@/lib/dom';
import { explain, type RenewalTermsRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 5: buried renewal terms.
 *
 * Finds text about auto-renewal, recurring billing, "cancel anytime" or a
 * trial that converts, and flags it when it is hard to read: computed font
 * size under 12px, or contrast against its background under 4.5:1 (3:1 for
 * large text, as in WCAG). The fix makes it 16px, black on white.
 *
 * Contrast is only judged when the background color can be known from
 * styles. Text over a picture or gradient is checked for size only.
 */
export function createRenewalTermsDetector(rules: RenewalTermsRules, env: DetectorEnv): Detector {
  return {
    id: 'renewal-terms',
    detect(root) {
      const candidates = findInnermostByText(root, {
        prefilter: (text) => rules.prefilter.test(text),
        maxTextLength: rules.maxTextLength,
        maxAncestorDepth: rules.maxAncestorDepth,
        match: (text) => (rules.termPatterns.some((pattern) => pattern.test(text)) ? true : null),
      });

      const findings: Finding[] = [];
      for (const el of candidates.keys()) {
        if (isSkipped(env, el) || !isRendered(el)) continue;
        const problem = readability(el, rules);
        if (!problem) continue;
        findings.push(
          makeFinding(env, rules, el, {
            explanation: explain(rules, problem),
            fix: {
              kind: 'make-readable',
              label: rules.fix.label,
              fontSizePx: rules.fix.fontSizePx,
              color: rules.fix.color,
              background: rules.fix.background,
            },
          }),
        );
      }
      return findings;
    },
  };
}

/** Why the text is hard to read: too small, too faint, both (`default`), or null if it is fine. */
export function readability(
  el: Element,
  rules: Pick<RenewalTermsRules, 'minFontSizePx' | 'minContrast' | 'largeText'>,
): 'small' | 'faint' | 'default' | null {
  const style = styleOf(el);
  const size = Number.parseFloat(style.fontSize);
  const small = Number.isFinite(size) && size < rules.minFontSizePx;

  let faint = false;
  const contrast = textContrast(el);
  if (contrast) {
    const weight = Number.parseInt(style.fontWeight, 10) || 400;
    const large = size >= rules.largeText.sizePx || (size >= rules.largeText.boldSizePx && weight >= 700);
    faint = contrast.ratio < (large ? rules.largeText.minContrast : rules.minContrast);
  }

  if (small && faint) return 'default';
  if (small) return 'small';
  if (faint) return 'faint';
  return null;
}
