import { afterEach, describe, expect, it } from 'vitest';
import { DefaultDetectorEnv } from '@/detectors/env';
import { createScarcityDetector, matchClaim } from '@/detectors/scarcity';
import { applyFix } from '@/fixes';
import { ATTR_UI } from '@/lib/ns';
import { loadRules } from '@/rules';
import type { Finding } from '@/types';
import { loadFixture, removeAllFixtures, removeSandboxes, sandbox, wait } from './helpers/fixture';

const rules = loadRules().scarcity;

afterEach(() => {
  removeAllFixtures();
  removeSandboxes();
});

describe('recognizing pressure claims', () => {
  it.each([
    ['Only 2 left!', 'stock', 2],
    ['Only 3 rooms left at this price', 'stock', 3],
    ['ONLY 1 SEAT REMAINING', 'stock', 1],
    ['Hurry, only 5 available', 'stock', 5],
    ['4 tickets left', 'stock', 4],
    ['2 left in stock', 'stock', 2],
    ['37 people are viewing this right now', 'viewers', 37],
    ['12 other shoppers have this in their cart', 'viewers', 12],
    ['1,204 … 86 customers looking at this hotel', 'viewers', 86],
    ['23 sold in the last hour', 'sales', 23],
    ['Booked 14 times in the last 24 hours', 'sales', 14],
    ['Selling fast', 'phrase', null],
    ['Selling out fast!', 'phrase', null],
    ['Almost gone', 'phrase', null],
    ['In high demand', 'phrase', null],
    ['Low stock', 'phrase', null],
    ['Last chance to buy', 'phrase', null],
    ['Hurry! Offer ends tonight', 'phrase', null],
  ])('reads "%s" as a %s claim', (text, kind, n) => {
    expect(matchClaim(text, rules.claims)).toEqual({ kind, n });
  });

  it.each([
    'In stock. Ships in 2 days.',
    '3 items in your basket',
    '12 people reviewed this book. 240 pages.',
    'From the station, take 2 left turns and the shop is on your right.',
    'Catalogue last updated on 3 May. We restock every Monday.',
    'Free delivery on orders over $25',
    'Rated 4.8 by 1,200 customers',
    'Stock photos by our staff',
    '5 stars',
  ])('does not read "%s" as a claim', (text) => {
    expect(matchClaim(text, rules.claims)).toBeNull();
  });
});

/** One claim element under a fake clock. */
function fakeClaim() {
  let now = 1_750_000_000_000;
  const box = sandbox((container) => {
    const claim = document.createElement('p');
    claim.id = 'claim';
    container.append(claim);
  });
  const el = box.querySelector<HTMLElement>('#claim')!;
  const detector = createScarcityDetector(rules, new DefaultDetectorEnv({ now: () => now }));
  return {
    el,
    /** Shows each text for two seconds, running the detector after each. */
    show(texts: string[]): Finding[] {
      let findings: Finding[] = [];
      for (const text of texts) {
        now += 2000;
        el.textContent = text;
        findings = detector.detect(document);
      }
      return findings;
    },
  };
}

describe('scarcity detector', () => {
  it('marks a claim as unverified, at low severity, with a dim-and-label fix', () => {
    const [finding] = fakeClaim().show(['Only 2 left in stock']);
    expect(finding).toMatchObject({
      detectorId: 'scarcity',
      severity: 'low',
      elementSelector: '#claim',
      plainExplanation: 'This claim pushes you to hurry. There is no way to check if it is true.',
      fix: { kind: 'dim-with-label', note: 'Unverified claim' },
    });
  });

  it('stays at low severity while a stock number only falls (that is what real stock does)', () => {
    const findings = fakeClaim().show(['Only 5 left', 'Only 4 left', 'Only 4 left', 'Only 2 left', 'Only 1 left']);
    expect(findings).toHaveLength(1);
    expect(findings[0]!.severity).toBe('low');
  });

  it('raises the finding when an "only N left" number goes up', () => {
    const findings = fakeClaim().show(['Only 2 left', 'Only 4 left']);
    expect(findings[0]).toMatchObject({
      severity: 'medium',
      plainExplanation: 'This number keeps jumping up and down. It looks made up to rush you.',
    });
  });

  it('lets a viewer count drift, but raises it when it keeps bouncing', () => {
    const drifting = fakeClaim().show(['10 people are viewing this', '12 people are viewing this', '15 people are viewing this', '14 people are viewing this']);
    expect(drifting[0]!.severity).toBe('low');

    removeSandboxes();
    const bouncing = fakeClaim().show(['37 people are viewing this', '52 people are viewing this', '29 people are viewing this', '44 people are viewing this']);
    expect(bouncing[0]!.severity).toBe('medium');
  });

  it('keeps one stable finding id while the number changes', () => {
    const claim = fakeClaim();
    const first = claim.show(['Only 2 left'])[0]!.id;
    const later = claim.show(['Only 4 left', 'Only 1 left'])[0]!.id;
    expect(later).toBe(first);
  });

  it('ignores claims that are not shown', () => {
    const claim = fakeClaim();
    claim.el.style.display = 'none';
    expect(claim.show(['Only 2 left'])).toEqual([]);
  });
});

describe('scarcity detector on the specimen page', () => {
  it('finds all five claims, then raises the two whose numbers jump around', async () => {
    const page = await loadFixture('scarcity');
    const detector = createScarcityDetector(rules, new DefaultDetectorEnv());

    let findings = detector.detect(page.doc);
    expect(findings.map((f) => f.elementSelector)).toEqual(['#fast', '#stock', '#viewers', '#booked', '#split']);
    expect(findings.every((f) => f.severity === 'low')).toBe(true);

    for (let i = 0; i < 6; i++) {
      await wait(1000);
      findings = detector.detect(page.doc);
    }
    const severity = Object.fromEntries(findings.map((f) => [f.elementSelector, f.severity]));
    expect(severity).toEqual({
      '#fast': 'low',
      '#stock': 'medium',
      '#viewers': 'medium',
      '#booked': 'low',
      '#split': 'low',
    });
  }, 20_000);
});

describe('scarcity fix', () => {
  it('dims the claim, adds an "Unverified claim" label, and can be undone', () => {
    const claim = fakeClaim();
    const [finding] = claim.show(['Only 2 left in stock']);

    const undo = applyFix(claim.el, finding!.fix!);
    expect(getComputedStyle(claim.el).opacity).toBe('0.55');
    const note = claim.el.nextElementSibling as HTMLElement;
    expect(note.getAttribute(ATTR_UI)).toBe('note');
    expect(note.textContent).toBe('Unverified claim');
    // The label is readable whatever the page looks like.
    expect(getComputedStyle(note).color).toBe('rgb(17, 17, 17)');
    expect(getComputedStyle(note).backgroundColor).toBe('rgb(255, 255, 255)');

    // The claim is still on the page (dimmed), so it is still reported; the label is not.
    const again = claim.show(['Only 2 left in stock']);
    expect(again.map((f) => f.elementSelector)).toEqual(['#claim']);

    undo?.();
    expect(getComputedStyle(claim.el).opacity).toBe('1');
    expect(document.querySelector(`[${ATTR_UI}="note"]`)).toBeNull();
  });
});
