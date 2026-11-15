import type { Rules } from '@/rules';
import type { Detector, DetectorId, Finding } from '@/types';
import { createAdLabelDetector } from './ad-label';
import { createAutoplayDetector } from './autoplay';
import { createBadgeDetector } from './badge';
import { createChoiceDetector } from './choice';
import { createConfirmshamingDetector } from './confirmshaming';
import { createConsentDetector } from './consent';
import { createCountdownDetector } from './countdown';
import { createEndlessDetector } from './endless';
import type { DetectorEnv } from './env';
import { createLookalikeDetector } from './lookalike';
import { createPrecheckedDetector } from './prechecked';
import { createReopenDetector } from './reopen';
import { createRenewalTermsDetector } from './renewal-terms';
import { createScarcityDetector } from './scarcity';

export { DefaultDetectorEnv, MemoryStore } from './env';
export type { DetectorEnv, ObservationStore } from './env';

/** Builds every Phase 1 detector. To add a detector, add its factory here. */
export function createDetectors(rules: Rules, env: DetectorEnv): Detector[] {
  return [
    createPrecheckedDetector(rules.prechecked, env),
    createConfirmshamingDetector(rules.confirmshaming, env),
    createCountdownDetector(rules.countdown, env),
    createScarcityDetector(rules.scarcity, env),
    createRenewalTermsDetector(rules.renewalTerms, env),
    createConsentDetector(rules.consent, env),
    createChoiceDetector(rules.choice, env),
    createAdLabelDetector(rules.adLabel, env),
    createReopenDetector(rules.reopen, env),
    createAutoplayDetector(rules.autoplay, env),
    createEndlessDetector(rules.endless, env),
    createBadgeDetector(rules.badge, env),
    createLookalikeDetector(rules.lookalike, env),
  ];
}

export interface RunOptions {
  /** Which detectors to run. Defaults to all. */
  isEnabled?: (id: DetectorId) => boolean;
  /** Safety cap so one noisy page cannot flood the UI. */
  maxPerDetector?: number;
  /** Called when a detector throws. One broken detector never stops the rest. */
  onError?: (id: DetectorId, error: unknown) => void;
}

/** Runs detectors over a document and returns all findings, in detector order. */
export function runDetectors(
  detectors: Detector[],
  root: Document,
  options: RunOptions = {},
): Finding[] {
  const findings: Finding[] = [];
  for (const detector of detectors) {
    if (options.isEnabled && !options.isEnabled(detector.id)) continue;
    try {
      const found = detector.detect(root);
      findings.push(...found.slice(0, options.maxPerDetector ?? found.length));
    } catch (error) {
      options.onError?.(detector.id, error);
    }
  }
  return findings;
}
