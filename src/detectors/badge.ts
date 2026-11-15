import { collectTextNodes, isRendered } from '@/lib/dom';
import { explain, type BadgeRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 13: a count that refills.
 *
 * Raised on evidence only. A small count on a button or link ("3", "9+") is
 * flagged when all of this was seen during one visit:
 *   1. the count was showing;
 *   2. the visitor clicked the button or link it sits on;
 *   3. the count went away; and
 *   4. it is back shortly after, without the page being reloaded.
 *
 * A count that stays cleared, or one the visitor never opened, is ordinary.
 * Only the number is read, never what is behind it.
 */
interface Seen {
  showing: boolean;
  /** When the count went away after the visitor used its control. 0 if not. */
  clearedAt: number;
  refilled: boolean;
}

export function createBadgeDetector(rules: BadgeRules, env: DetectorEnv): Detector {
  const seen = new Map<Element, Seen>();

  return {
    id: 'badge',
    detect(root) {
      const now = env.now();
      const showing = new Set<Element>();
      for (const node of collectTextNodes(root, (text) => rules.countPattern.test(text))) {
        const badge = node.parentElement;
        const owner = badge?.closest(rules.controlSelector);
        if (!badge || !owner || isSkipped(env, owner) || !isRendered(badge)) continue;
        const box = badge.getBoundingClientRect();
        if (badge !== owner && (box.width > rules.maxBadgePx || box.height > rules.maxBadgePx)) continue;
        if (badge === owner) continue; // a button that only says "3" is a page number, not a badge
        showing.add(owner);
      }

      const findings: Finding[] = [];
      for (const [owner, state] of seen) {
        if (!owner.isConnected) {
          seen.delete(owner);
          continue;
        }
        if (state.showing && !showing.has(owner)) {
          state.showing = false;
          state.clearedAt = env.userTouched(owner) ? now : 0;
        }
      }
      for (const owner of showing) {
        const state = seen.get(owner) ?? { showing: false, clearedAt: 0, refilled: false };
        seen.set(owner, state);
        if (!state.showing && state.clearedAt > 0 && now - state.clearedAt <= rules.withinSeconds * 1000) state.refilled = true;
        state.showing = true;
        if (state.refilled) findings.push(makeFinding(env, rules, owner, { explanation: explain(rules) }));
      }
      return findings;
    },
  };
}
