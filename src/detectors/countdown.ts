import { collectTextNodes, isRendered } from '@/lib/dom';
import { selectorFor } from '@/lib/selector';
import { fillTemplate, normalizeText, shortHash } from '@/lib/text';
import { explain, type CountdownRules } from '@/rules';
import { PRODUCT_NAME } from '@/brand';
import type { Detector, Finding } from '@/types';
import { isSkipped, makeFinding, type DetectorEnv } from './env';

/**
 * Detector 3: fake countdown timers.
 *
 * A timer is only flagged on evidence, never on looks:
 *  - "starts over": on an earlier visit to this page the timer showed less
 *    time than it shows now, after allowing for the time that passed; or
 *  - "loops": during this visit it counted down and then jumped back up.
 *
 * To compare visits, the last value seen is remembered per page + element.
 * What is stored is a short hash of the page address (without query or
 * fragment) and of the element's selector, the seconds shown, and when. It
 * stays on this device and expires.
 */

/** What is remembered about one timer between page loads. */
export interface TimerRecord {
  /** Seconds the timer showed when last seen. */
  v: number;
  /** When that was (ms since the epoch). */
  t: number;
  /** Page-load session that wrote this. */
  s: string;
}

interface Track {
  key: string;
  last: { v: number; t: number };
  /** Times it was seen counting down at a believable pace. */
  ticks: number;
  /** What an earlier visit left behind, if anything. */
  baseline: TimerRecord | null;
  startsOver: boolean;
  loops: boolean;
}

export const TIMER_KEY_PREFIX = 't:';

export function createCountdownDetector(rules: CountdownRules, env: DetectorEnv): Detector {
  const tracks = new WeakMap<Element, Track>();

  return {
    id: 'countdown',
    detect(root) {
      const now = env.now();
      const findings: Finding[] = [];

      for (const [el, seconds] of findTimers(root, rules)) {
        if (isSkipped(env, el) || !isRendered(el)) continue;
        if (nearMedia(el) || !inSalesContext(el, rules)) continue;

        let track = tracks.get(el);
        if (!track) {
          const key = timerKey(root, el);
          track = {
            key,
            last: { v: seconds, t: now },
            ticks: 0,
            baseline: readRecord(env, key, now, rules),
            startsOver: false,
            loops: false,
          };
          tracks.set(el, track);
        } else if (seconds !== track.last.v) {
          const elapsed = (now - track.last.t) / 1000;
          const dropped = track.last.v - seconds;
          if (dropped > 0 && dropped <= elapsed + rules.toleranceSeconds) {
            track.ticks++;
          } else if (dropped <= -rules.loopJumpSeconds && track.ticks >= 1) {
            // It was counting down, and now shows more time than before.
            track.loops = true;
          }
          track.last = { v: seconds, t: now };
        }

        // A real deadline keeps counting while you are away. Compare with
        // what an earlier visit saw, less the time that has passed since.
        if (track.baseline && !track.startsOver) {
          const expected = Math.max(0, track.baseline.v - (now - track.baseline.t) / 1000);
          if (seconds > expected + rules.toleranceSeconds) track.startsOver = true;
        }

        const record: TimerRecord = { v: seconds, t: now, s: env.sessionId };
        env.store.set(track.key, record);

        if (track.ticks < rules.minTicks || !(track.startsOver || track.loops)) continue;
        findings.push(
          makeFinding(env, rules, el, {
            explanation: explain(rules, track.loops ? 'loop' : 'default'),
            severity: track.loops ? 'high' : rules.severity,
            fix: {
              kind: 'hide-with-note',
              label: rules.fix.label,
              note: fillTemplate(rules.fix.note, { product: PRODUCT_NAME }),
            },
          }),
        );
      }
      return findings;
    },
  };
}

/** Reads text like "09:59", "1:02:03" or "2h 14m 59s" as seconds. Null if it is not a time. */
export function parseCountdown(text: string, patterns: RegExp[]): number | null {
  for (const pattern of patterns) {
    const groups = pattern.exec(text)?.groups;
    if (!groups) continue;
    const part = (name: string) => (groups[name] === undefined ? null : Number(groups[name]));
    const d = part('d');
    const h = part('h');
    const m = part('m');
    const s = part('s');
    if (m === null || s === null || s > 59) continue;
    if ((h !== null || d !== null) && m > 59) continue;
    if (d !== null && h !== null && h > 23) continue;
    return ((d ?? 0) * 24 + (h ?? 0)) * 3600 + m * 60 + s;
  }
  return null;
}

/** The smallest elements whose text is (or contains) one countdown value. */
function findTimers(root: Document, rules: CountdownRules): Map<Element, number> {
  const found = new Map<Element, number>();
  for (const node of collectTextNodes(root, (text) => /\d/.test(text), 4000)) {
    let el = node.parentElement;
    for (let depth = 0; el && depth <= rules.maxAncestorDepth; depth++, el = el.parentElement) {
      if (found.has(el)) break;
      const text = normalizeText(el.textContent ?? '');
      if (text.length > rules.maxTextLength) break;
      const seconds = parseCountdown(text, rules.timePatterns);
      if (seconds !== null) {
        found.set(el, seconds);
        break;
      }
    }
  }
  return found;
}

/** Media players count down too ("-3:45 left"). Those are not sales pressure. */
function nearMedia(el: Element): boolean {
  let node: Element | null = el;
  for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) {
    if (node.querySelector('video, audio')) return true;
  }
  return false;
}

/**
 * Is this timer sales pressure? Two scopes are read:
 *  - the timer's own sentence decides whether it is a harmless kind
 *    ("Resend code in 0:30"). A neighbor's wording must not excuse it;
 *  - the wider block decides whether sales wording is nearby.
 */
function inSalesContext(el: Element, rules: CountdownRules): boolean {
  const near = textAround(el, rules.nearContextLength);
  if (rules.ignoreContext.some((pattern) => pattern.test(near))) return false;
  if (!rules.requireSalesContext) return true;
  const wide = textAround(el, rules.contextLength);
  return rules.salesContext.some((pattern) => pattern.test(wide));
}

/** Text of the largest ancestor (up to four levels) that is no longer than `maxLength`. */
function textAround(el: Element, maxLength: number): string {
  let widest = el;
  let node = el.parentElement;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    if ((node.textContent ?? '').length > maxLength) break;
    widest = node;
  }
  return normalizeText(widest.textContent ?? '');
}

/** Storage key for a timer: hashes only, so no readable address is stored. */
function timerKey(root: Document, el: Element): string {
  const location = root.location;
  const page = location ? `${location.origin}${location.pathname}` : '';
  return `${TIMER_KEY_PREFIX}${shortHash(page)}${shortHash(selectorFor(el))}`;
}

function readRecord(env: DetectorEnv, key: string, now: number, rules: CountdownRules): TimerRecord | null {
  const record = env.store.get(key);
  if (!isTimerRecord(record)) return null;
  if (record.s === env.sessionId) return null; // written during this same page load
  if (now - record.t > rules.maxRecordAgeHours * 3_600_000 || record.t > now) return null;
  return record;
}

export function isTimerRecord(value: unknown): value is TimerRecord {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.v === 'number' &&
    Number.isFinite(record.v) &&
    typeof record.t === 'number' &&
    Number.isFinite(record.t) &&
    typeof record.s === 'string'
  );
}

/**
 * Keeps stored timer records small and fresh: drops expired and malformed
 * ones, then the oldest beyond the cap. Returns the keys to delete.
 */
export function expiredTimerKeys(
  entries: [string, unknown][],
  now: number,
  rules: Pick<CountdownRules, 'maxRecordAgeHours' | 'maxStoredTimers'>,
): string[] {
  const maxAge = rules.maxRecordAgeHours * 3_600_000;
  const remove: string[] = [];
  const keep: [string, TimerRecord][] = [];
  for (const [key, value] of entries) {
    if (!isTimerRecord(value) || now - value.t > maxAge) remove.push(key);
    else keep.push([key, value]);
  }
  keep.sort((a, b) => b[1].t - a[1].t);
  for (const [key] of keep.slice(rules.maxStoredTimers)) remove.push(key);
  return remove;
}
