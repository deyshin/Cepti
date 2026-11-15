import { buttonLabel, isRendered, viewOf } from '@/lib/dom';
import { explain, type EndlessRules } from '@/rules';
import type { Detector } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 12: a page with no end.
 *
 * Raised on evidence only. Each time the detectors run, the page's height is
 * compared with last time. Growth counts when the visitor was near the old
 * bottom, which is what "more loads as you arrive" looks like. After a few
 * such loads, the list that keeps growing is flagged.
 *
 * If the visitor pressed a "Load more" control, they asked for more, and the
 * page is left alone for the rest of the visit.
 *
 * There is no fix yet (a speed bump is planned for a later phase).
 */
export function createEndlessDetector(rules: EndlessRules, env: DetectorEnv): Detector {
  let lastHeight = 0;
  let loads = 0;
  let asked = false;
  let counts = new Map<Element, number>();
  let feed: Element | null = null;

  /** Lists with enough items to be a feed, and how many items each has. */
  const snapshot = (root: Document): Map<Element, number> => {
    const out = new Map<Element, number>();
    for (const el of Array.from(root.body?.querySelectorAll('*') ?? [])) {
      if (el.childElementCount >= rules.minItems && !isSkipped(env, el)) out.set(el, el.childElementCount);
    }
    return out;
  };

  return {
    id: 'endless',
    detect(root) {
      const view = viewOf(root);
      const height = root.documentElement.scrollHeight;
      const previous = lastHeight;
      lastHeight = height;

      if (!asked) {
        asked = Array.from(root.querySelectorAll(rules.moreControlSelector)).some(
          (el) => env.userTouched(el) && rules.morePatterns.some((pattern) => pattern.test(buttonLabel(el))),
        );
      }
      if (asked) return [];

      const grew = previous > 0 && height - previous >= rules.minGrowthPx;
      const wasNearBottom = view.scrollY + view.innerHeight >= previous - rules.nearBottomPx;
      // Growth before any scrolling is the page still loading, not a feed feeding.
      if (grew && wasNearBottom && view.scrollY > 0) {
        loads += 1;
        const now = snapshot(root);
        let best: Element | null = null;
        let bestGain = 0;
        for (const [el, count] of now) {
          const gain = count - (counts.get(el) ?? count);
          // The innermost list that gained items: later entries are deeper in the tree.
          if (gain > 0 && gain >= bestGain) {
            best = el;
            bestGain = gain;
          }
        }
        if (best) feed = best;
        counts = now;
      } else if (counts.size === 0 && previous === 0) {
        counts = snapshot(root);
      }

      if (loads < rules.minLoads || !feed || !feed.isConnected || !isRendered(feed)) return [];
      return [makeFinding(env, rules, feed, { explanation: explain(rules) })];
    },
  };
}
