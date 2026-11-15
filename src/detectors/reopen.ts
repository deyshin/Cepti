import { isRendered } from '@/lib/dom';
import { normalizeText } from '@/lib/text';
import { explain, type ReopenRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 10: a pop-up that comes back.
 *
 * Raised on evidence only. A box is flagged when all of this was seen during
 * one visit:
 *   1. it was on screen;
 *   2. the visitor clicked something inside it (answered it or closed it);
 *   3. it went away; and
 *   4. it is on screen again shortly after.
 *
 * A box that shows once, or that the visitor opens again themselves much
 * later, is ordinary. The fix hides the box and leaves a note where it was.
 *
 * Pages often rebuild a pop-up instead of re-showing the same element, so a
 * box is recognised by the start of its text, not by its element.
 */
interface Seen {
  visible: boolean;
  /** When it went away after the visitor used it. 0 if that has not happened. */
  closedAt: number;
  returned: boolean;
}

export function createReopenDetector(rules: ReopenRules, env: DetectorEnv): Detector {
  const seen = new Map<string, Seen>();
  const lastElement = new Map<string, Element>();

  return {
    id: 'reopen',
    detect(root) {
      const now = env.now();
      const onScreen = new Map<string, Element>();
      for (const el of Array.from(root.querySelectorAll(rules.overlaySelector))) {
        if (isSkipped(env, el) || !isRendered(el)) continue;
        const key = normalizeText(el.textContent ?? '').slice(0, rules.keyLength);
        if (key && !onScreen.has(key)) onScreen.set(key, el);
      }

      // Boxes that were on screen and are gone: did the visitor send them away?
      for (const [key, state] of seen) {
        if (!state.visible || onScreen.has(key)) continue;
        state.visible = false;
        const el = lastElement.get(key);
        const used = el !== undefined && Array.from(el.querySelectorAll(rules.controlSelector)).some((c) => env.userTouched(c));
        state.closedAt = used ? now : 0;
        if (!used) state.returned = false;
      }

      const findings: Finding[] = [];
      for (const [key, el] of onScreen) {
        const state = seen.get(key) ?? { visible: false, closedAt: 0, returned: false };
        seen.set(key, state);
        if (!state.visible && state.closedAt > 0 && now - state.closedAt <= rules.withinSeconds * 1000) state.returned = true;
        state.visible = true;
        lastElement.set(key, el);
        if (!state.returned) continue;
        findings.push(
          makeFinding(env, rules, el, {
            explanation: explain(rules),
            fix: { kind: 'hide-with-note', label: rules.fix.label, note: rules.fix.note },
          }),
        );
      }
      return findings;
    },
  };
}
