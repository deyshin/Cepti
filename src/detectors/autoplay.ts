import { findInnermostByText, isRendered } from '@/lib/dom';
import { explain, type AutoplayRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 11: the next one starts by itself.
 *
 * Finds a short clock next to words like "Next episode in 8" or "Up next in
 * 5s" and flags it once the number has been seen going down. A sentence that
 * only mentions a time ("Next train in 5 minutes", "Next episode in 3 days")
 * never ticks in seconds and is left alone.
 *
 * There is no fix: only the player can stop itself. The finding is a warning.
 */
export function createAutoplayDetector(rules: AutoplayRules, env: DetectorEnv): Detector {
  let last = new WeakMap<Element, number>();
  let ticking = new WeakSet<Element>();

  return {
    id: 'autoplay',
    detect(root) {
      const candidates = findInnermostByText(root, {
        prefilter: (text) => rules.prefilter.test(text),
        maxTextLength: rules.maxTextLength,
        maxAncestorDepth: rules.maxAncestorDepth,
        match: (text) => secondsLeft(text, rules),
      });

      const findings: Finding[] = [];
      for (const [el, seconds] of candidates) {
        if (isSkipped(env, el) || !isRendered(el)) continue;
        const before = last.get(el);
        // One step down is a clock. A jump back up is the next round starting.
        if (before !== undefined && seconds < before) ticking.add(el);
        last.set(el, seconds);
        if (!ticking.has(el)) continue;
        findings.push(makeFinding(env, rules, el, { explanation: explain(rules) }));
      }
      return findings;
    },
  };
}

/** The seconds on an autoplay clock in this text, or null if there is none. */
export function secondsLeft(text: string, rules: AutoplayRules): number | null {
  for (const pattern of rules.clockPatterns) {
    const value = pattern.exec(text)?.groups?.n;
    if (value === undefined) continue;
    const seconds = Number.parseInt(value, 10);
    if (Number.isFinite(seconds) && seconds <= rules.maxSeconds) return seconds;
  }
  return null;
}
