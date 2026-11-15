import { record } from 'rrweb';
import { ATTR_UI, OVERLAY_TAG } from '@/lib/ns';
import type { ReportRules } from '@/rules';

/**
 * A short recording of what just happened on the page, for reports.
 *
 * It only runs when the user switched it on in settings. It lives in memory,
 * holds at most the last two segments (about 20 to 40 seconds), and is thrown
 * away when the page is left. It reaches a file only if the user ticks
 * "include the recording" on a report and saves it.
 *
 * Masking happens while recording, so unmasked text is never held:
 *  - every piece of page text is replaced by asterisks;
 *  - every form field is masked, whatever its type;
 *  - images, fonts and canvases are not copied;
 *  - comments and scripts are left out, and any comment that slips through is emptied;
 *  - this add-on's own interface is left out.
 * When a recording is put into a report, addresses lose their query string
 * and fragment, and `value` attributes are removed.
 */
export interface Recorder {
  stop(): void;
  /** How many events are held right now. */
  size(): number;
  /** The recording so far, redacted. Plain data. */
  events(): unknown[];
}

export type RecorderFactory = (doc: Document, rules: ReportRules) => Recorder | null;

export const startRecorder: RecorderFactory = (_doc, rules) => {
  let segments: unknown[][] = [[]];
  const stop = record({
    emit(event, isCheckout) {
      if (isCheckout) segments = [...segments.slice(-1), []];
      segments[segments.length - 1]!.push(event);
    },
    checkoutEveryNms: rules.recordingSegmentSeconds * 1000,
    maskAllInputs: true,
    maskTextSelector: '*',
    blockSelector: `${OVERLAY_TAG}, [${ATTR_UI}]`,
    inlineImages: false,
    collectFonts: false,
    recordCanvas: false,
    // Comments and scripts are text nobody sees, and they are not masked. Leave them out.
    slimDOMOptions: 'all',
    sampling: { mousemove: 100, scroll: 200, input: 'last' },
  });
  if (!stop) return null;
  return {
    stop: () => stop(),
    size: () => segments.reduce((total, segment) => total + segment.length, 0),
    events: () => redactEvents(segments.flat(), rules),
  };
};

/** A deep copy of recorded events with addresses trimmed and typed values removed. */
export function redactEvents(events: unknown[], rules: ReportRules): unknown[] {
  const urls = new Set(rules.urlAttributes);
  const dropped = new Set(rules.droppedAttributes);
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(copy);
    if (typeof value !== 'object' || value === null) return value;
    const out: Record<string, unknown> = {};
    // rrweb node type 5 is a comment: hidden text that masking does not cover.
    const isComment = (value as { type?: unknown; textContent?: unknown }).type === 5 && 'textContent' in value;
    for (const [key, inner] of Object.entries(value)) {
      if (isComment && key === 'textContent') {
        out[key] = '';
        continue;
      }
      if (dropped.has(key)) continue;
      out[key] = urls.has(key) && typeof inner === 'string' ? trimAddress(inner) : copy(inner);
    }
    return out;
  };
  return events.map(copy);
}

function trimAddress(address: string): string {
  const cut = address.search(/[?#]/);
  return cut === -1 ? address : address.slice(0, cut);
}
