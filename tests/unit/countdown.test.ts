import { afterEach, describe, expect, it } from 'vitest';
import { createCountdownDetector, expiredTimerKeys, parseCountdown, type TimerRecord } from '@/detectors/countdown';
import { DefaultDetectorEnv, MemoryStore } from '@/detectors/env';
import { applyFix } from '@/fixes';
import { ATTR_UI } from '@/lib/ns';
import { loadRules } from '@/rules';
import type { Finding } from '@/types';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox, wait } from './helpers/fixture';

const rules = loadRules().countdown;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

describe('reading a countdown value', () => {
  const p = rules.timePatterns;
  it.each([
    ['09:59', 599],
    ['00:04', 4],
    ['1:02:03', 3723],
    ['Sale ends in 14:59!', 899],
    ['00 : 14 : 59', 899],
    ['00HRS: 14MIN: 59SEC', 899],
    ['2h 14m 59s', 8099],
    ['14 min 59 sec', 899],
    ['1d 02h 03m 04s', 93784],
  ])('reads "%s" as %i seconds', (text, seconds) => {
    expect(parseCountdown(text, p)).toBe(seconds);
  });

  it.each(['no digits here', '12', '$19.99', '09:75', '3 items', '2024-01-15', '1,299.00', 'Version 10.4.2'])(
    'does not read "%s" as a time',
    (text) => {
      expect(parseCountdown(text, p)).toBeNull();
    },
  );
});

/**
 * A page under a fake clock. `visit()` starts a new page load (new element,
 * new detector, new session) that shares the remembered timer values, like a
 * reload does.
 */
function fakePage(lead = 'Flash sale ends in ') {
  const store = new MemoryStore();
  let now = 1_750_000_000_000;
  let session = 0;

  return {
    store,
    advance(seconds: number) {
      now += seconds * 1000;
    },
    visit() {
      removeSandboxes();
      const box = sandbox((container) => {
        const line = document.createElement('p');
        line.append(lead);
        const timer = document.createElement('span');
        timer.id = 'timer';
        line.append(timer);
        container.append(line);
      });
      const timer = box.querySelector<HTMLElement>('#timer')!;
      const env = new DefaultDetectorEnv({ now: () => now, store, sessionId: `visit-${++session}` });
      const detector = createCountdownDetector(rules, env);
      const format = (total: number) =>
        `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

      return {
        timer,
        box,
        /** Shows each value for one second and runs the detector after each. */
        watch(values: number[]): Finding[] {
          let findings: Finding[] = [];
          values.forEach((value, index) => {
            if (index > 0) now += 1000;
            timer.textContent = format(value);
            findings = detector.detect(document);
          });
          return findings;
        },
      };
    },
  };
}

describe('countdown detector, on evidence only', () => {
  it('does not flag a timer on a first visit, however long it ticks', () => {
    const page = fakePage();
    expect(page.visit().watch([599, 598, 597, 596, 595, 594, 593])).toEqual([]);
  });

  it('flags a timer that shows more time on a later visit than a real deadline would', () => {
    const page = fakePage();
    page.visit().watch([599, 598, 597, 596, 595]);
    page.advance(30);

    const second = page.visit();
    // Needs to be seen ticking before it is flagged.
    expect(second.watch([599])).toEqual([]);
    expect(second.watch([598])).toEqual([]);
    const findings = second.watch([597]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      detectorId: 'countdown',
      severity: 'medium',
      elementSelector: '#timer',
      plainExplanation: 'This timer started over when the page loaded again. The deadline may not be real.',
      fix: { kind: 'hide-with-note', label: 'Hide this timer' },
    });
  });

  it('does not flag a real deadline that kept counting while the page was closed', () => {
    const page = fakePage();
    page.visit().watch([599, 598, 597, 596, 595]);
    page.advance(30);
    expect(page.visit().watch([565, 564, 563, 562])).toEqual([]);

    // Even hours later, and after it has run out.
    page.advance(3600);
    expect(page.visit().watch([0, 0, 0])).toEqual([]);
  });

  it('allows a few seconds of slack for a quick reload', () => {
    const page = fakePage();
    page.visit().watch([599, 598]);
    page.advance(1);
    // Two seconds were "given back": within tolerance, not evidence.
    expect(page.visit().watch([599, 598, 597, 596])).toEqual([]);
  });

  it('flags a timer that runs out and starts again in the same visit', () => {
    const page = fakePage('Your cart is reserved for ');
    const visit = page.visit();
    expect(visit.watch([3, 2, 1, 0])).toEqual([]);
    const findings = visit.watch([0, 4]);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      severity: 'high',
      plainExplanation: 'This timer ran out and then started again. The deadline is not real.',
    });
    // Once seen, it stays flagged.
    expect(visit.watch([4, 3, 2])).toHaveLength(1);
  });

  it('ignores a small upward correction (clock resync)', () => {
    const page = fakePage();
    expect(page.visit().watch([100, 99, 98, 99, 98, 97, 98, 97])).toEqual([]);
  });

  it('only flags timers that sit next to sales wording', () => {
    const page = fakePage('Next train departs in ');
    page.visit().watch([599, 598, 597, 596, 595]);
    page.advance(30);
    expect(page.visit().watch([599, 598, 597, 596])).toEqual([]);
  });

  it('ignores "resend code" and session timers even though they restart', () => {
    for (const lead of ['Resend code in ', 'Special offer: your session will expire in ']) {
      const page = fakePage(lead);
      page.visit().watch([30, 29, 28, 27, 26, 25]);
      page.advance(20);
      expect(page.visit().watch([30, 29, 28, 27]), lead).toEqual([]);
    }
  });

  it('ignores countdowns that belong to a media player', () => {
    const page = fakePage('Deal of the day trailer, time left ');
    const first = page.visit();
    first.box.querySelector('p')!.append(document.createElement('video'));
    first.watch([599, 598, 597, 596, 595]);
    page.advance(30);
    const second = page.visit();
    second.box.querySelector('p')!.append(document.createElement('video'));
    expect(second.watch([599, 598, 597, 596])).toEqual([]);
  });

  it('forgets what it saw after the record expires', () => {
    const page = fakePage();
    page.visit().watch([599, 598, 597, 596, 595]);
    page.advance((rules.maxRecordAgeHours + 1) * 3600);
    expect(page.visit().watch([599, 598, 597, 596])).toEqual([]);
  });

  it('never flags times that do not move', () => {
    const page = fakePage('Sale! Doors open at ');
    page.visit().watch([570, 570, 570]);
    page.advance(60);
    expect(page.visit().watch([570, 570, 570, 570])).toEqual([]);
  });

  it('stores only hashes, a number and a time: no address, no page text', () => {
    const page = fakePage();
    page.visit().watch([599, 598, 597]);
    const entries = page.store.entries();
    expect(entries).toHaveLength(1);
    const [key, value] = entries[0]!;
    expect(key).toMatch(/^t:[0-9a-f]{16}$/);
    expect(Object.keys(value as TimerRecord).sort()).toEqual(['s', 't', 'v']);
    expect(JSON.stringify(entries)).not.toContain('localhost');
    expect(JSON.stringify(entries)).not.toContain('timer');
  });
});

describe('countdown detector on the specimen page', () => {
  it('flags the looping cart timer in one visit, and the two restarting timers after a reload', async () => {
    const store = new MemoryStore();
    const page = await loadFixture('countdown');
    const first = createCountdownDetector(rules, new DefaultDetectorEnv({ store }));

    let findings: Finding[] = [];
    for (let i = 0; i < 7; i++) {
      findings = first.detect(page.doc);
      await wait(1000);
    }
    // First visit: only the loop is provable. The other two have no history yet.
    expect(findings.map((f) => f.elementSelector)).toEqual(['#cart-timer']);
    expect(findings[0]!.severity).toBe('high');

    const doc = await page.reload();
    const second = createCountdownDetector(rules, new DefaultDetectorEnv({ store }));
    for (let i = 0; i < 4; i++) {
      findings = second.detect(doc);
      await wait(1000);
    }
    const flagged = findings.map((f) => f.elementSelector);
    expect(flagged).toContain('#deal-timer');
    expect(flagged).toContain('#sale-boxes');
    // Nothing but the three timers themselves: not the card or strip around them.
    for (const selector of flagged) expect(['#deal-timer', '#sale-boxes', '#cart-timer']).toContain(selector);
  }, 30_000);

  it('leaves the honest clocks on the clean page alone, across a reload', async () => {
    const store = new MemoryStore();
    const page = await loadFixture('clean');
    const first = createCountdownDetector(rules, new DefaultDetectorEnv({ store }));
    for (let i = 0; i < 5; i++) {
      expect(first.detect(page.doc)).toEqual([]);
      await wait(1000);
    }
    // The real deadline was remembered, so the reload is a real test of it.
    expect(store.entries().length).toBeGreaterThanOrEqual(1);

    const doc = await page.reload();
    const second = createCountdownDetector(rules, new DefaultDetectorEnv({ store }));
    for (let i = 0; i < 4; i++) {
      expect(second.detect(doc)).toEqual([]);
      await wait(1000);
    }
  }, 30_000);
});

describe('countdown fix', () => {
  it('hides the timer, leaves a note in its place, and undo brings it back', () => {
    const page = fakePage();
    page.visit().watch([599, 598, 597, 596, 595]);
    page.advance(30);
    const visit = page.visit();
    const [finding] = visit.watch([599, 598, 597]);

    const undo = applyFix(visit.timer, finding!.fix!);
    expect(getComputedStyle(visit.timer).display).toBe('none');
    const note = visit.timer.nextElementSibling as HTMLElement;
    expect(note.getAttribute(ATTR_UI)).toBe('note');
    expect(note.textContent).toBe('Timer hidden. It starts over, so the deadline may not be real.');

    // The hidden timer and our own note are not flagged again.
    expect(visit.watch([596, 595])).toEqual([]);

    undo?.();
    expect(getComputedStyle(visit.timer).display).not.toBe('none');
    expect(visit.box.querySelector(`[${ATTR_UI}]`)).toBeNull();
  });
});

describe('pruning remembered timers', () => {
  const now = 1_750_000_000_000;
  const record = (ageHours: number): TimerRecord => ({ v: 10, t: now - ageHours * 3_600_000, s: 'x' });

  it('drops expired and malformed records and keeps the newest up to the cap', () => {
    const entries: [string, unknown][] = [
      ['fresh', record(1)],
      ['old', record(30)],
      ['broken', { v: 'ten' }],
      ['newest', record(0)],
      ['middle', record(2)],
    ];
    expect(expiredTimerKeys(entries, now, { maxRecordAgeHours: 24, maxStoredTimers: 100 }).sort()).toEqual([
      'broken',
      'old',
    ]);
    expect(expiredTimerKeys(entries, now, { maxRecordAgeHours: 24, maxStoredTimers: 2 }).sort()).toEqual([
      'broken',
      'middle',
      'old',
    ]);
  });
});
