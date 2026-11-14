import {
  buttonLabel,
  containsTypingField,
  innermost,
  isEditableContext,
  isRendered,
} from '@/lib/dom';
import { explain, type ConfirmshamingRules } from '@/rules';
import type { Detector } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 2: confirmshaming.
 *
 * Flags decline links and buttons whose wording shames the reader for saying
 * no ("No thanks, I don't want to save money"). The fix rewrites the caption
 * to a neutral "No thanks".
 */
export function createConfirmshamingDetector(
  rules: ConfirmshamingRules,
  env: DetectorEnv,
): Detector {
  return {
    id: 'confirmshaming',
    detect(root) {
      const matched: Element[] = [];
      for (const el of Array.from(root.querySelectorAll(rules.clickableSelector))) {
        // Pages have hundreds of links. Drop the long ones cheaply, before
        // reading the caption the way a person would (which needs layout).
        if ((el.textContent ?? '').length > rules.maxLabelLength * 2) continue;
        if (isSkipped(env, el) || isEditableContext(el) || containsTypingField(el)) continue;
        const label = buttonLabel(el);
        if (!label || label.length > rules.maxLabelLength) continue;
        if (!rules.shamePatterns.some((pattern) => pattern.test(label))) continue;
        if (!isRendered(el)) continue;
        matched.push(el);
      }

      // A link wrapping a button would otherwise be reported twice.
      return innermost(matched).map((el) =>
        makeFinding(env, rules, el, {
          explanation: explain(rules),
          fix: { kind: 'rewrite-label', label: rules.fix.label, text: rules.fix.replacement },
        }),
      );
    },
  };
}
