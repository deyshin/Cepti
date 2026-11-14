import { findInnermostByText, isRendered } from '@/lib/dom';
import { explain, type ScarcityClaim, type ScarcityRules } from '@/rules';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 4: fake scarcity and urgency.
 *
 * Flags claims such as "only 2 left", "37 people are viewing this" and
 * "selling fast". On their own they are marked as unverified (low). If the
 * number is then seen jumping around (stock going *up*, or a count that
 * keeps reversing direction), the finding is raised: real numbers do not
 * behave like a random-number generator.
 *
 * The fix dims the claim and labels it "Unverified claim".
 */

interface Track {
  /** The distinct values seen, oldest first, with when each was first seen. */
  values: { n: number; t: number }[];
  changing: boolean;
}

export function createScarcityDetector(rules: ScarcityRules, env: DetectorEnv): Detector {
  const tracks = new WeakMap<Element, Track>();

  return {
    id: 'scarcity',
    detect(root) {
      const now = env.now();
      const findings: Finding[] = [];

      for (const [el, claim] of findClaims(root, rules)) {
        if (isSkipped(env, el) || !isRendered(el)) continue;

        let changing = false;
        if (claim.n !== null) {
          let track = tracks.get(el);
          if (!track) {
            track = { values: [], changing: false };
            tracks.set(el, track);
          }
          observe(track, claim.kind, claim.n, now, rules);
          changing = track.changing;
        }

        findings.push(
          makeFinding(env, rules, el, {
            explanation: explain(rules, changing ? 'changing' : 'default'),
            severity: changing ? 'medium' : rules.severity,
            fix: { kind: 'dim-with-label', label: rules.fix.label, note: rules.fix.note },
          }),
        );
      }
      return findings;
    },
  };
}

interface FoundClaim {
  kind: ScarcityClaim['kind'];
  /** The number in the claim, when it has one. */
  n: number | null;
}

/** Matches text against the claim patterns. Exported for tests. */
export function matchClaim(text: string, claims: ScarcityClaim[]): FoundClaim | null {
  for (const claim of claims) {
    const match = claim.pattern.exec(text);
    if (!match) continue;
    const raw = match.groups?.n;
    return { kind: claim.kind, n: raw === undefined ? null : Number(raw) };
  }
  return null;
}

/** The smallest elements whose text makes a scarcity or urgency claim. */
function findClaims(root: Document, rules: ScarcityRules): Map<Element, FoundClaim> {
  return findInnermostByText(root, {
    prefilter: (text) => rules.prefilter.test(text),
    maxTextLength: rules.maxTextLength,
    maxAncestorDepth: rules.maxAncestorDepth,
    match: (text) => matchClaim(text, rules.claims),
  });
}

/** Records a value and decides whether the number is behaving like a made-up one. */
function observe(track: Track, kind: FoundClaim['kind'], n: number, now: number, rules: ScarcityRules): void {
  const last = track.values[track.values.length - 1];
  if (last && last.n === n) return;
  track.values.push({ n, t: now });

  const windowStart = now - rules.changing.windowSeconds * 1000;
  track.values = track.values.filter((value) => value.t >= windowStart).slice(-12);
  if (track.changing || track.values.length < 2) return;

  let reversals = 0;
  let previousDirection = 0;
  for (let i = 1; i < track.values.length; i++) {
    const direction = Math.sign(track.values[i]!.n - track.values[i - 1]!.n);
    // "Only N left" going up means the number was never a real stock count.
    if (kind === 'stock' && direction > 0 && rules.changing.stockIncreaseCounts) track.changing = true;
    if (previousDirection !== 0 && direction !== 0 && direction !== previousDirection) reversals++;
    if (direction !== 0) previousDirection = direction;
  }
  if (reversals >= rules.changing.minReversals) track.changing = true;
}
