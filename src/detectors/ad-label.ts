import { findInnermostByText, isRendered } from '@/lib/dom';
import { explain, type AdLabelRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';
import { readability } from './renewal-terms';

/**
 * Detector 9: hard-to-see advert label.
 *
 * Finds the word that says something is an advert ("Sponsored", "Promoted",
 * "Paid post", "Ad") and flags it when it is tiny or faint, by the same test
 * as buried renewal terms. An advert with a readable label is ordinary
 * advertising and is left alone. The fix makes the label 16px, black on white.
 *
 * Only an element whose whole text is such a label counts, so an article that
 * mentions "sponsored content" in a sentence is not touched.
 */
export function createAdLabelDetector(rules: AdLabelRules, env: DetectorEnv): Detector {
  return {
    id: 'ad-label',
    detect(root) {
      const candidates = findInnermostByText(root, {
        prefilter: (text) => rules.prefilter.test(text),
        maxTextLength: rules.maxTextLength,
        maxAncestorDepth: rules.maxAncestorDepth,
        match: (text) => (rules.labelPatterns.some((pattern) => pattern.test(text.replace(/^[^\p{L}]+|[^\p{L}\p{N}]+$/gu, ''))) ? true : null),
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
