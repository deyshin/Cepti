/** Phase 1 detectors, in the order they are listed to users. */
export const DETECTOR_IDS = [
  'prechecked',
  'confirmshaming',
  'countdown',
  'scarcity',
  'renewal-terms',
  'consent',
  'choice',
  'ad-label',
  'reopen',
  'autoplay',
  'endless',
  'badge',
  'lookalike',
] as const;

export type DetectorId = (typeof DETECTOR_IDS)[number];

export type Severity = 'low' | 'medium' | 'high';

/**
 * A fix, described as plain data so it can cross the messaging boundary
 * (content script ↔ popup). `src/fixes/` knows how to apply and undo each kind.
 * `label` is the caption of the button that runs the fix.
 */
export type FixAction =
  | { kind: 'uncheck'; label: string }
  | { kind: 'rewrite-label'; label: string; text: string }
  | { kind: 'hide-with-note'; label: string; note: string }
  | { kind: 'dim-with-label'; label: string; note: string }
  | { kind: 'make-readable'; label: string; fontSizePx: number; color: string; background: string }
  | { kind: 'equalize-choice'; label: string; referenceSelector: string };

export type FixKind = FixAction['kind'];

/** One thing a detector found on the page. */
export interface Finding {
  /** Stable for the life of the flagged element. */
  id: string;
  detectorId: DetectorId;
  severity: Severity;
  /** CSS selector that resolves to the flagged element. */
  elementSelector: string;
  /** Plain language, 6th–8th grade reading level, at most two sentences. */
  plainExplanation: string;
  fix?: FixAction;
}

/** The common detector interface. */
export interface Detector {
  readonly id: DetectorId;
  detect(root: Document): Finding[];
}

export type FindingStatus = 'open' | 'fixed' | 'dismissed';

/** A finding plus what the UI needs to show it. Plain data. */
export interface FindingView extends Finding {
  /** 1-based number shown on the badge and in the list. */
  number: number;
  /** Short name of the kind of problem. */
  title: string;
  /** A few words from the flagged element, to help find it. Never typed input. */
  excerpt: string;
  status: FindingStatus;
}
