import { viewOf } from '@/lib/dom';
import { selectorFor } from '@/lib/selector';
import type { ReportRules } from '@/rules';
import type { FindingView } from '@/types';
import { addressOf, scrubText, words } from './redact';
import { snapshotElement, type SnapNode } from './snapshot';

/**
 * "Report this page": a description of a confusing or deceptive screen that
 * the user chooses to save. It is built on the device, shown to the user in
 * full before anything is kept, and saved only as a file and in this
 * browser's own storage. It is never sent anywhere.
 */
export const REPORT_REASONS = ['deceptive', 'confusing', 'unclear', 'blocked'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export interface ReportDraft {
  reason: ReportReason;
  /** The user's own words, typed into this add-on's form (not into the page). */
  note: string;
  /** The part of the page the user pointed at, if any. */
  element: Element | null;
  /** Keep the page's words (scrubbed) instead of masking them. */
  includeWords: boolean;
  /** A picture of the page as a data URL, if the user asked for one. */
  screenshot: string | null;
  /** Put the recording of the last moments into the report. */
  includeRecording: boolean;
}

export interface Report {
  schema: 1;
  app: { name: string; version: string };
  createdAt: string;
  reason: ReportReason;
  note: string;
  wordsIncluded: boolean;
  page: { address: string; title: string; viewport: [number, number]; scroll: [number, number] };
  element: { selector: string; tree: SnapNode } | null;
  findings: { detector: string; title: string; severity: string; status: string; selector: string }[];
  /** A JPEG of the visible page. Shows everything that was on screen. */
  screenshot: { dataUrl: string } | null;
  /** rrweb events from the last moments. Text and fields are masked. */
  recording: { format: 'rrweb'; events: unknown[] } | null;
}

export interface ReportContext {
  doc: Document;
  rules: ReportRules;
  findings: FindingView[];
  app: { name: string; version: string };
  now: () => number;
  /** The recording so far, redacted, or null when nothing is being recorded. */
  recording?: () => unknown[] | null;
}

export function buildReport(draft: ReportDraft, context: ReportContext): Report {
  const { doc, rules } = context;
  const view = viewOf(doc);
  return {
    schema: 1,
    app: context.app,
    createdAt: new Date(context.now()).toISOString(),
    reason: draft.reason,
    note: scrubText(draft.note.trim().slice(0, rules.maxNoteLength), rules),
    wordsIncluded: draft.includeWords,
    page: {
      address: addressOf(doc),
      title: words(doc.title, draft.includeWords, rules),
      viewport: [view.innerWidth, view.innerHeight],
      scroll: [Math.round(view.scrollX), Math.round(view.scrollY)],
    },
    element:
      draft.element && draft.element.isConnected
        ? { selector: selectorFor(draft.element), tree: snapshotElement(draft.element, draft.includeWords, rules) }
        : null,
    screenshot: draft.screenshot ? { dataUrl: draft.screenshot } : null,
    recording: recordingFor(draft, context),
    findings: context.findings.map((finding) => ({
      detector: finding.detectorId,
      title: finding.title,
      severity: finding.severity,
      status: finding.status,
      selector: finding.elementSelector,
    })),
  };
}

function recordingFor(draft: ReportDraft, context: ReportContext): Report['recording'] {
  if (!draft.includeRecording) return null;
  const events = context.recording?.();
  return events && events.length > 0 ? { format: 'rrweb', events } : null;
}

/** The copy kept in the browser: the same report without its two heavy parts. */
export function lightCopy(report: Report): Report & { inFileOnly: string[] } {
  const inFileOnly = [report.screenshot ? 'screenshot' : '', report.recording ? 'recording' : ''].filter(Boolean);
  return { ...report, screenshot: null, recording: null, inFileOnly };
}

/** A file name for a report: product name, date and time. */
export function reportFileName(report: Report): string {
  const stamp = report.createdAt.replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `${report.app.name.toLowerCase()}-report-${stamp}.json`;
}
