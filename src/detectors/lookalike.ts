import { asciiSkeleton, foldUnicode, splitHostname } from '@/lib/hostname';
import { decodeLabel } from '@/lib/punycode';
import { editDistance } from '@/lib/similarity';
import { explain, type LookalikeKind, type LookalikeRules } from '@/rules';
import type { Detector } from '@/types';
import { hostnameOf, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 7: lookalike domains.
 *
 * Compares the page's hostname with a bundled list of well-known sites and
 * flags three kinds of imitation:
 *  - homograph:  letters from another alphabet that look the same
 *                (xn--pypal-4ve.com shows as "pаypal.com" with a Cyrillic а);
 *  - confusable: ASCII tricks (paypa1.com, rnicrosoft.com, pay-pal.com);
 *  - near:       one or two typos away from a well-known name.
 *
 * Only the hostname is read. Nothing on the page is looked at, and nothing
 * is looked up anywhere: the list ships with the extension.
 *
 * There is no fix for a fake address. The first two kinds raise a warning
 * banner at the top of the page. It never blocks the page and can be closed.
 * "Near" is only listed, because honest sites can be one letter away from a
 * famous name.
 */

export interface LookalikeVerdict {
  kind: LookalikeKind;
  /** The page's registrable domain, e.g. "paypa1.com". */
  domain: string;
  /** The well-known domain it resembles, e.g. "paypal.com". */
  brand: string;
}

export function createLookalikeDetector(rules: LookalikeRules, env: DetectorEnv): Detector {
  let cached: { hostname: string; verdict: LookalikeVerdict | null } | undefined;

  return {
    id: 'lookalike',
    detect(root) {
      const hostname = hostnameOf(env, root);
      if (!cached || cached.hostname !== hostname) {
        cached = { hostname, verdict: analyzeHostname(hostname, rules) };
      }
      const verdict = cached.verdict;
      if (!verdict || !root.documentElement) return [];

      const key = verdict.kind === 'confusable' ? 'default' : verdict.kind;
      return [
        makeFinding(env, rules, root.documentElement, {
          explanation: explain(rules, key, { host: verdict.domain, brand: verdict.brand }),
          // Kinds that raise the warning banner are high; the rest are listed quietly.
          severity: rules.bannerOn.includes(verdict.kind) ? 'high' : 'medium',
          variant: verdict.kind,
        }),
      ];
    },
  };
}

/** Judges one hostname. Pure: no DOM, no network. */
export function analyzeHostname(hostname: string, rules: LookalikeRules): LookalikeVerdict | null {
  const parts = splitHostname(hostname, rules.multiPartSuffixes);
  if (!parts) return null;
  const { label, tld, domain } = parts;

  // A well-known site itself, or anything under it, is never a lookalike.
  if (rules.topDomains.has(domain)) return null;

  const shown = decodeLabel(label);
  const isInternational = shown !== label || /[^\x00-\x7f]/.test(shown);
  const folded = isInternational ? foldUnicode(shown, rules.unicodeConfusables) : label;
  const skeleton = asciiSkeleton(folded, rules.asciiConfusables);

  for (const brand of rules.brands) {
    if (brand.label.length < rules.minBrandLength) continue;
    if (brand.skeleton !== skeleton) continue;
    // The same name on another ending (google.de) is not an imitation of the letters.
    if (!isInternational && label === brand.label) return null;
    return { kind: isInternational ? 'homograph' : 'confusable', domain, brand: brand.domain };
  }

  // Typos are only judged for plain ASCII names that are not known honest neighbors.
  if (isInternational || rules.nearAllowLabels.has(label) || rules.brandLabels.has(label)) return null;
  for (const brand of rules.brands) {
    if (rules.nearRequiresSameTld && brand.tld !== tld) continue;
    const max = allowedDistance(brand.label.length, rules);
    if (max === 0) continue;
    const distance = editDistance(label, brand.label, max);
    if (distance >= 1 && distance <= max) return { kind: 'near', domain, brand: brand.domain };
  }
  return null;
}

function allowedDistance(brandLength: number, rules: LookalikeRules): number {
  let max = 0;
  for (const tier of rules.editDistance) {
    if (brandLength >= tier.minBrandLength) max = Math.max(max, tier.max);
  }
  return max;
}
